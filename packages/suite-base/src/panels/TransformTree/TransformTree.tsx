// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";
import { defaultRangeExtractor, Range, useVirtualizer } from "@tanstack/react-virtual";
import cx from "clsx";
import { TFunction } from "i18next";
import * as _ from "lodash-es";
import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { useDeepMemo } from "@digitalis/hooks";
import { SettingsTreeAction } from "@digitalis/suite";
import {
  useBlocksSubscriptions,
  useDataSourceInfo,
  useMessageReducer,
} from "@digitalis/suite-base/PanelAPI";
import { CopyNameMenu } from "@digitalis/suite-base/components/CopyNameMenu";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { FilterBar, FilterCount, FilterField } from "@digitalis/suite-base/components/FilterBar";
import { useMessagePipelineBatchedWhenHidden } from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectCurrentTime,
  selectLastSeekTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { OneOffPanelContext } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import { PanelLogLevel } from "@digitalis/suite-base/components/types";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import {
  FROM_COLOR,
  FrameMeasureCard,
  TO_COLOR,
} from "@digitalis/suite-base/panels/ThreeDeeRender/FrameMeasureCard";
import {
  clearFrames,
  FRAME_MEASUREMENT_VARIABLE,
  FrameMeasurement,
  parseFrameMeasurement,
  setEnd,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/frameMeasurement";
import {
  applyOffset,
  FrameOffset,
  frameOffset,
  quatToEulerDegrees,
  RotationConvention,
  parseTransformOffsets,
  TRANSFORM_OFFSETS_VARIABLE,
  TransformOffsets,
  withFrameOffset,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/transformOffsets";
import {
  allUnattachedFrames,
  useUnattachedFramesStore,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/unattachedFrames";
import { formatSeconds } from "@digitalis/suite-base/panels/TopicHealth/health";
import { SubscribePayload } from "@digitalis/suite-base/players/types";
import { usePanelSettingsTreeUpdate } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { SaveConfig } from "@digitalis/suite-base/types/panels";
import { Tooltip, useMediaQuery } from "@digitalis/suite-base/ui";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";
import { iconSize } from "@digitalis/theme";
import { ChevronRightIcon, ExpandMoreIcon, WarningIcon } from "@digitalis/theme/src/icons";

import { AttachFrame } from "./AttachFrame";
import { OffsetEditor, RotationConventionInfo } from "./OffsetEditor";
import classes from "./TransformTree.module.css";
import { TRANSFORM_TREE_BUTTONS } from "./buttons";
import {
  buildSettingsTree,
  DEFAULT_ROTATION_CONVENTION,
  resolveTopics,
  settingsActionReducer,
} from "./settings";
import { TRANSFORM_TREE_SHORTCUTS } from "./shortcuts";
import { isTransformSchema } from "./transforms";
import {
  addTransformState,
  ATTACHED_TOPIC,
  buildRows,
  EMPTY_TRANSFORM_STATE,
  filterRows,
  measureBetween,
  mergeEntries,
  TransformState,
  withAttachedFrames,
} from "./tree";
import { FrameEntries, FrameEntry, FrameRow, FrameWarning, TransformTreeConfig } from "./types";
import { useRecentTransforms } from "./useRecentTransforms";

type Props = {
  config: TransformTreeConfig;
  saveConfig: SaveConfig<TransformTreeConfig>;
};

const EMPTY_ENTRIES: FrameEntries = new Map();

const onlyTopics = (entries: FrameEntries, topics: ReadonlySet<string>): FrameEntries =>
  new Map([...entries].filter(([, entry]) => topics.has(entry.topic)));

const NO_COLLAPSED: ReadonlySet<string> = new Set();
const ZERO_OFFSET: FrameOffset = { xyz: [0, 0, 0], rpy: [0, 0, 0] };

/**
 * Fixed widths (in characters of the monospace table font) for the value columns, so the layout
 * never shifts while playing when a value gains a sign or a digit. Each fits its header and the
 * largest expected value: "-12345.678" m, "-180.0" °, "9999.999" s, "1000.0" Hz.
 */
const VALUE_COLUMNS = [
  { key: "x", chars: 10, groupStart: true },
  { key: "y", chars: 10, groupStart: false },
  { key: "z", chars: 10, groupStart: false },
  { key: "roll", chars: 11, groupStart: true }, // +2 for the convention ⓘ in its header
  { key: "pitch", chars: 9, groupStart: false },
  { key: "yaw", chars: 9, groupStart: false },
  { key: "age", chars: 9, groupStart: true },
  { key: "rate", chars: 9, groupStart: false },
] as const;
/** A topic's peek is small and has no settings: where each frame is, the rest in the tooltips */
const PEEK_COLUMNS = VALUE_COLUMNS.filter(
  ({ key }) => key === "x" || key === "y" || key === "z",
).map((column) => ({ ...column, chars: 8 }));
const FRAME_COLUMN_MIN_CHARS = 24;
// Matches the frame cell indentation per tree level below.
const INDENT_PX = 12;
// Matches the cell padding in TransformTree.style.ts: 8px per side, 20px left at a group start.
const columnWidth = ({ chars, groupStart }: { chars: number; groupStart: boolean }) =>
  `calc(${chars}ch + ${groupStart ? 28 : 16}px)`;
// The frame column fits the deepest level, also while it is collapsed: opening a frame moves no column.
const tableMinWidth = (maxDepth: number) =>
  `calc(${
    FRAME_COLUMN_MIN_CHARS + VALUE_COLUMNS.reduce((sum, column) => sum + column.chars, 0)
  }ch + ${16 * (VALUE_COLUMNS.length + 1) + 12 * 3 + maxDepth * INDENT_PX}px)`;

// Rows not rendered yet are taken to be this high; the stacked ones are for a name of one line
const ROW_HEIGHT = 22;
const STACKED_ROW_HEIGHT = 56;
/** Widest panel with stacked rows on touch screens, as in TransformTree.module.css */
const STACKED_MAX_WIDTH = 1100;

/** Fixed decimals so decimal points line up in a right-aligned column; no "-0.000". */
function formatFixed(value: number, digits: number): string {
  const text = value.toFixed(digits);
  return /^-0\.?0*$/.test(text) ? text.slice(1) : text;
}

/** The transform that is rendered: the recorded one plus the layout-wide offset, if any */
function displayedTransform(
  entry: FrameEntry,
  offset: FrameOffset | undefined,
): Pick<FrameEntry, "translation" | "rotation"> {
  if (!offset) {
    return entry;
  }
  const { translation: t, rotation: q } = entry;
  const { position, rotation } = applyOffset([t.x, t.y, t.z], [q.x, q.y, q.z, q.w], offset);
  return {
    translation: { x: position[0], y: position[1], z: position[2] },
    rotation: { x: rotation[0], y: rotation[1], z: rotation[2], w: rotation[3] },
  };
}

/** Warning icon whose tooltip lists the problems */
function FrameWarnings({ text }: { text: string }): React.JSX.Element {
  return (
    <Tooltip title={<span className={classes.multiline}>{text}</span>}>
      <span className={classes.warningIcon} role="img" aria-label={text} tabIndex={0}>
        <WarningIcon style={{ fontSize: iconSize.base }} />
      </span>
    </Tooltip>
  );
}

function warningMessage(
  t: TFunction<"transformTree">,
  row: FrameRow,
  warning: FrameWarning,
): string {
  switch (warning) {
    case "multipleParents":
      return t("warnings.multipleParents", { parents: row.entry?.parents.join(", ") ?? "" });
    case "stale":
      return t("warnings.stale", {
        age: formatSeconds(row.age ?? 0),
        period: formatSeconds(row.rate != undefined ? 1 / row.rate : 0),
      });
    case "noData":
      return t("warnings.noData");
  }
}

export function TransformTree({ config, saveConfig }: Props): React.JSX.Element {
  const { t } = useTranslation("transformTree");
  const { t: tMenu } = useTranslation("panelContextMenu");
  const { topics, playerId } = useDataSourceInfo();

  const transformTopics = useMemo(
    () => topics.filter((topic) => isTransformSchema(topic.schemaName)).map(({ name }) => name),
    [topics],
  );

  const resolvedTopics = useMemo(
    () => resolveTopics(config, transformTopics),
    [config, transformTopics],
  );
  // Deep-memoized so unrelated config changes (e.g. collapsing a frame) keep the same arrays,
  // which would otherwise reset the data and resubscribe.
  const visibleTopics = useDeepMemo(
    resolvedTopics.filter((topic) => topic.visible).map(({ name }) => name),
  );
  const staticTopicNames = useDeepMemo(
    resolvedTopics.filter((topic) => topic.visible && topic.isStatic).map(({ name }) => name),
  );
  const visibleTopicSet = useMemo(() => new Set(visibleTopics), [visibleTopics]);
  const staticTopics = useMemo(() => new Set(staticTopicNames), [staticTopicNames]);

  const peekTopic = useContext(OneOffPanelContext)?.peekTopic;
  const isPeek = peekTopic != undefined;
  const valueColumns = isPeek ? PEEK_COLUMNS : VALUE_COLUMNS;

  const convention = config.rotationConvention ?? DEFAULT_ROTATION_CONVENTION;

  const updatePanelSettingsTree = usePanelSettingsTreeUpdate();
  const settingsActionHandler = useCallback(
    (action: SettingsTreeAction) => {
      saveConfig((previous) => settingsActionReducer(previous, action));
    },
    [saveConfig],
  );

  // Entries remember every parent a frame had, including from topics that are now hidden, so
  // start over when the visible topics change. useMessageReducer calls `restore` on a seek and
  // whenever `restore` itself changes, so a new function per topic set resets the state.
  const restoreEntries = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator -- a new topic set resets the state
    void visibleTopics;
    return (): TransformState => EMPTY_TRANSFORM_STATE;
  }, [visibleTopics]);

  // Dynamic and static transforms around the current playback position.
  const streamed = useMessageReducer<TransformState>({
    topics: visibleTopics,
    restore: restoreEntries,
    addMessages: addTransformState,
    // `known` records every frame seen across seeks after each render; a batched hidden value
    // could be dropped by a seek before it is rendered and recorded.
    batchWhenHidden: false,
  });

  // Static transforms are published once, usually at the start of a recording, so a seek would
  // lose them. Preload them from the whole recording when the data source supports it.
  const staticSubscriptions = useMemo<SubscribePayload[]>(
    () => [...staticTopics].map((topic) => ({ topic, preloadType: "full" })),
    [staticTopics],
  );
  const staticBlocks = useBlocksSubscriptions(staticSubscriptions);
  const preloadedStatic = useMemo(
    () =>
      addTransformState(
        EMPTY_TRANSFORM_STATE,
        staticBlocks.flatMap((block) => Object.values(block).flat()),
      ),
    [staticBlocks],
  );

  const dynamicTopics = useMemo(
    () => visibleTopics.filter((topic) => !staticTopics.has(topic)),
    [staticTopics, visibleTopics],
  );
  const recent = useRecentTransforms(dynamicTopics);

  const recordedCurrent = useMemo(
    () =>
      onlyTopics(
        mergeEntries(mergeEntries(preloadedStatic.entries, recent.entries), streamed.entries),
        visibleTopicSet,
      ),
    [preloadedStatic, recent, streamed, visibleTopicSet],
  );
  const malformedTopics = useMemo(
    () =>
      new Set([
        ...preloadedStatic.malformedTopics,
        ...recent.malformedTopics,
        ...streamed.malformedTopics,
      ]),
    [preloadedStatic.malformedTopics, recent.malformedTopics, streamed.malformedTopics],
  );

  useEffect(() => {
    updatePanelSettingsTree({
      actionHandler: settingsActionHandler,
      nodes: buildSettingsTree(resolvedTopics, malformedTopics, convention, t),
    });
  }, [
    convention,
    malformedTopics,
    resolvedTopics,
    settingsActionHandler,
    t,
    updatePanelSettingsTree,
  ]);

  // Every frame seen for this data source, so the tree keeps its shape across seeks.
  const knownRef = useRef({ playerId, visibleTopics, entries: EMPTY_ENTRIES });
  const recordedKnown = useMemo(() => {
    const previous =
      knownRef.current.playerId === playerId && knownRef.current.visibleTopics === visibleTopics
        ? knownRef.current.entries
        : EMPTY_ENTRIES;
    return mergeEntries(previous, recordedCurrent);
  }, [recordedCurrent, playerId, visibleTopics]);
  // Only remember committed results; a render React discards must not change what is known.
  useEffect(() => {
    knownRef.current = { playerId, visibleTopics, entries: recordedKnown };
  }, [recordedKnown, playerId, visibleTopics]);

  // Ages follow playback while shown; a hidden panel catches up once per interval, and right away
  // on a seek so the clock matches the (unbatched) transforms and warns of no false staleness
  const currentTime = useMessagePipelineBatchedWhenHidden(selectCurrentTime, {
    flushKey: selectLastSeekTime,
  });
  const now = currentTime ? toSec(currentTime) : undefined;

  // Manual adjustments shared with every 3D and Image panel of the layout
  const { globalVariables, setGlobalVariables } = useGlobalVariables();
  const offsetsValue = globalVariables[TRANSFORM_OFFSETS_VARIABLE];
  const offsets = useMemo(() => parseTransformOffsets(offsetsValue), [offsetsValue]);
  const setOffsets = useCallback(
    (next: TransformOffsets) => {
      setGlobalVariables({ [TRANSFORM_OFFSETS_VARIABLE]: next });
    },
    [setGlobalVariables],
  );
  // Frames attached in the offsets join the tree; kept out of `known` so detaching removes them
  const current = useMemo(
    () => withAttachedFrames(recordedCurrent, offsets, now),
    [recordedCurrent, offsets, now],
  );
  const known = useMemo(
    () => withAttachedFrames(recordedKnown, offsets, now),
    [recordedKnown, offsets, now],
  );
  // Frame-to-frame measurement shared with every 3D and Transform Tree panel of the layout
  const measurementValue = globalVariables[FRAME_MEASUREMENT_VARIABLE];
  const measurement = useMemo(() => parseFrameMeasurement(measurementValue), [measurementValue]);
  const setMeasurement = useCallback(
    (next: FrameMeasurement) => {
      setGlobalVariables({ [FRAME_MEASUREMENT_VARIABLE]: next });
    },
    [setGlobalVariables],
  );
  const setMeasureEnd = useCallback(
    (frame: string, end: "from" | "to") => {
      setMeasurement(setEnd(measurement, end, frame));
    },
    [measurement, setMeasurement],
  );
  // Only transforms at the current time, so a seek never shows numbers from before it
  const measured = useMemo(() => {
    const { from, to } = measurement;
    if (from == undefined || to == undefined) {
      return undefined;
    }
    return measureBetween(current, from, to, (entry) => {
      const { translation, rotation } = displayedTransform(
        entry,
        offsets.showOriginal === true ? undefined : frameOffset(offsets, entry.child),
      );
      return {
        position: [translation.x, translation.y, translation.z],
        rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
      };
    });
  }, [current, measurement, offsets]);

  const [selectedFrame, setSelectedFrame] = useState<string | undefined>();
  const attach = useCallback(
    (frame: string, parent: string) => {
      setOffsets(withFrameOffset(offsets, frame, { ...ZERO_OFFSET, parent }));
      setSelectedFrame(frame);
    },
    [offsets, setOffsets],
  );
  const selectFrame = useCallback((frame: string) => {
    setSelectedFrame((previous) => (previous === frame ? undefined : frame));
  }, []);

  const collapsed = useMemo(() => new Set(config.collapsed), [config.collapsed]);
  // Attached frames never go stale
  const rowStaticTopics = useMemo(() => new Set([...staticTopics, ATTACHED_TOPIC]), [staticTopics]);
  const treeRows = useMemo(
    () => buildRows({ current, known, now, collapsed, staticTopics: rowStaticTopics }),
    [current, known, now, collapsed, rowStaticTopics],
  );

  // Warnings and counts cover every frame, including those under collapsed frames.
  const allRows = useMemo(
    () =>
      collapsed.size === 0
        ? treeRows
        : buildRows({
            current,
            known,
            now,
            collapsed: NO_COLLAPSED,
            staticTopics: rowStaticTopics,
          }),
    [treeRows, collapsed.size, current, known, now, rowStaticTopics],
  );
  const [query, setQuery] = useState("");
  const { rows, matchCount } = useMemo(
    () =>
      query.trim() === ""
        ? { rows: treeRows, matchCount: allRows.length }
        : filterRows(allRows, query),
    [allRows, query, treeRows],
  );
  const frameNames = useMemo(() => allRows.map((row) => row.frame).sort(), [allRows]);
  const roots = useMemo(
    () => allRows.filter((row) => row.depth === 0).map((row) => row.frame),
    [allRows],
  );
  // Frames open 3D panels found in messages that no transform connects; the tree can't know them
  const reportedByPanel = useUnattachedFramesStore((state) => state.byPanel);
  const unattached = useMemo(() => {
    const inTree = new Set(allRows.map((row) => row.frame));
    return allUnattachedFrames({ byPanel: reportedByPanel }).filter((frame) => !inTree.has(frame));
  }, [allRows, reportedByPanel]);
  const attachSuggestions = useMemo(() => [...unattached, ...roots], [unattached, roots]);
  const hasRecordedParent = useCallback(
    (frame: string) => recordedKnown.has(frame),
    [recordedKnown],
  );

  // Report each problem once in the panel log when it appears, with details. "noData" is left out
  // because it is expected for a moment after every seek.
  const { log } = usePanelContext();
  const loggedRef = useRef(new Set<string>());
  useEffect(() => {
    if (log == undefined) {
      return;
    }
    const messages = new Map<string, { level: PanelLogLevel; message: string }>();
    for (const topic of resolvedTopics) {
      if (topic.visible && !topic.available) {
        messages.set(`topic:${topic.name}`, {
          level: "warn",
          message: `${topic.name}: ${t("settings.topicUnavailable")}`,
        });
      }
    }
    for (const topic of malformedTopics) {
      messages.set(`malformed:${topic}`, {
        level: "error",
        message: `${topic}: ${t("settings.malformedTransforms")}`,
      });
    }
    for (const row of allRows) {
      for (const warning of row.warnings) {
        if (warning !== "noData") {
          messages.set(`${warning}:${row.frame}`, {
            level: "warn",
            message: `${row.frame}: ${warningMessage(t, row, warning)}`,
          });
        }
      }
    }
    if (roots.length > 1) {
      messages.set(`roots:${roots.join(",")}`, {
        level: "warn",
        message: `${t("multipleRoots", { count: roots.length })}: ${roots.join(", ")}`,
      });
    }
    for (const [key, { level, message }] of messages) {
      if (!loggedRef.current.has(key)) {
        log(level, message);
      }
    }
    loggedRef.current = new Set(messages.keys());
  }, [allRows, log, malformedTopics, resolvedTopics, roots, t]);

  const toggleCollapsed = useCallback(
    (frame: string) => {
      saveConfig({
        collapsed: collapsed.has(frame)
          ? [...collapsed].filter((other) => other !== frame)
          : [...collapsed, frame],
      });
    },
    [collapsed, saveConfig],
  );

  const staticCount = [...known.values()].filter((entry) => staticTopics.has(entry.topic)).length;
  const peekCount = [...known.values()].filter((entry) => entry.topic === peekTopic).length;
  const rootCount = roots.length;
  const maxDepth = allRows.reduce((max, row) => Math.max(max, row.depth), 0);
  const warningCount = allRows.reduce((sum, row) => sum + row.warnings.length, 0);
  const warningDetails = allRows
    .flatMap((row) =>
      row.warnings.map((warning) => `${row.frame}: ${warningMessage(t, row, warning)}`),
    )
    .join("\n");
  const notYetPublishedCount = allRows.filter((row) => row.notYetPublished).length;
  const adjustedCount = Object.keys(offsets.frames).length;
  // Result edits must be based on the transform at the current time, not one from before a seek
  const selectedCurrentEntry = selectedFrame != undefined ? current.get(selectedFrame) : undefined;
  const selectedEntry =
    selectedCurrentEntry ?? (selectedFrame != undefined ? known.get(selectedFrame) : undefined);

  // Only the rows in view are rendered: most of them change with every transform message
  const scrollRef = useRef<HTMLDivElement>(null);
  const isTouch = useMediaQuery("(hover: none)");
  // Also when out of view: the selected row, and the row last focused, which would lose the focus.
  // Its neighbors are where Tab goes next.
  const [focusedFrame, setFocusedFrame] = useState<string | undefined>();
  const keptIndexes = useMemo(() => {
    const focused = rows.findIndex((row) => row.frame === focusedFrame);
    const selected = rows.findIndex((row) => row.frame === selectedFrame);
    return [...(focused >= 0 ? [focused - 1, focused, focused + 1] : []), selected].filter(
      (index) => index >= 0 && index < rows.length,
    );
  }, [focusedFrame, rows, selectedFrame]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (): number =>
      isTouch && (virtualizer.scrollRect?.width ?? 0) <= STACKED_MAX_WIDTH
        ? STACKED_ROW_HEIGHT
        : ROW_HEIGHT,
    overscan: 10,
    rangeExtractor: useCallback(
      (range: Range) =>
        [...new Set([...defaultRangeExtractor(range), ...keptIndexes])].sort((a, b) => a - b),
      [keptIndexes],
    ),
    getItemKey: (index) => rows[index]!.frame,
    measureElement: (element) => element.getBoundingClientRect().height,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const padBottom = virtualizer.getTotalSize() - (virtualRows.at(-1)?.end ?? 0);

  let body: React.ReactNode;
  if (resolvedTopics.length === 0) {
    body = <EmptyState>{t("noTransformTopics")}</EmptyState>;
  } else if (visibleTopics.length === 0) {
    body = <EmptyState>{t("allTopicsHidden")}</EmptyState>;
  } else if (allRows.length === 0) {
    body = <EmptyState>{t("waitingForTransforms")}</EmptyState>;
  } else {
    body = (
      <>
        <div className={classes.summary}>
          {isPeek ? (
            <span>{t("peekFrameCount", { shown: peekCount, count: known.size })}</span>
          ) : (
            <>
              <span>{t("frameCount", { count: known.size })}</span>
              <span>{t("staticCount", { count: staticCount })}</span>
            </>
          )}
          {notYetPublishedCount > 0 && (
            <span>{t("notYetPublishedCount", { count: notYetPublishedCount })}</span>
          )}
          {rootCount > 1 && (
            <Tooltip describeChild title={roots.join(", ")}>
              <span
                className={classes.warningText}
                role="note"
                aria-label={t("multipleRoots", { count: rootCount })}
                tabIndex={0}
              >
                <WarningIcon style={{ fontSize: iconSize.base }} />{" "}
                {t("multipleRoots", { count: rootCount })}
              </span>
            </Tooltip>
          )}
          {warningCount > 0 && (
            <Tooltip
              describeChild
              title={<span className={classes.multiline}>{warningDetails}</span>}
            >
              <span
                className={classes.warningText}
                role="note"
                aria-label={t("warningCount", { count: warningCount })}
                tabIndex={0}
              >
                <WarningIcon style={{ fontSize: iconSize.base }} />{" "}
                {t("warningCount", { count: warningCount })}
              </span>
            </Tooltip>
          )}
          {adjustedCount > 0 && (
            <span className={classes.adjusted}>
              {t("adjustedCount", { count: adjustedCount })}
              {offsets.showOriginal === true && ` (${t("showingOriginal")})`}
            </span>
          )}
          {!isPeek && (
            <AttachFrame
              suggestions={attachSuggestions}
              parents={frameNames}
              hasRecordedParent={hasRecordedParent}
              onAttach={attach}
            />
          )}
        </div>
        <div className={classes.scroll} ref={scrollRef}>
          <table
            className={cx(classes.table, isPeek && classes.peekTable)}
            aria-rowcount={rows.length + 1}
            style={
              {
                minWidth: isPeek ? undefined : tableMinWidth(maxDepth),
                // For the stacked rows of touch screens, which are grids instead of table rows
                "--value-columns": valueColumns.map(columnWidth).join(" "),
                "--indent": `${INDENT_PX}px`,
                "--max-depth": Math.max(1, maxDepth),
              } as React.CSSProperties
            }
          >
            <colgroup>
              <col />
              {valueColumns.map((column) => (
                <col key={column.key} style={{ width: columnWidth(column) }} />
              ))}
            </colgroup>
            <thead>
              <tr aria-rowindex={1}>
                <th>{t("columns.frame")}</th>
                {valueColumns.map((column) => (
                  <th key={column.key} className={cx(column.groupStart && classes.groupStart)}>
                    {column.key === "roll" && (
                      <RotationConventionInfo text={t(`rotationConvention.${convention}`)} />
                    )}
                    {t(`columns.${column.key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody
              onFocus={(event) => {
                setFocusedFrame(event.target.closest("tr")?.dataset.copyName);
              }}
            >
              {virtualRows.map(({ index, start }, i) => {
                const row = rows[index]!;
                const gap = start - (virtualRows[i - 1]?.end ?? 0);
                return (
                  <Fragment key={row.frame}>
                    {gap > 0 && <SpacerRow height={gap} />}
                    <FrameTableRow
                      ref={virtualizer.measureElement}
                      index={index}
                      row={row}
                      collapsed={collapsed.has(row.frame)}
                      onToggle={toggleCollapsed}
                      offset={
                        offsets.showOriginal === true ? undefined : frameOffset(offsets, row.frame)
                      }
                      adjusted={frameOffset(offsets, row.frame) != undefined}
                      selected={row.frame === selectedFrame}
                      onSelect={selectFrame}
                      convention={convention}
                      measureEnd={
                        row.frame === measurement.from
                          ? "from"
                          : row.frame === measurement.to
                            ? "to"
                            : undefined
                      }
                      onMeasure={setMeasureEnd}
                      isPeek={isPeek}
                      className={cx(
                        row.warnings.length > 0 && classes.warningRow,
                        isPeek && row.entry?.topic !== peekTopic && classes.otherTopicRow,
                      )}
                    />
                  </Fragment>
                );
              })}
              {padBottom > 0 && <SpacerRow height={padBottom} />}
            </tbody>
          </table>
        </div>
        {!isPeek && (measurement.from != undefined || measurement.to != undefined) && (
          <FrameMeasureCard
            className={classes.measureCard}
            frames={frameNames}
            measurement={measurement}
            onChange={setMeasurement}
            onClose={() => {
              setMeasurement(clearFrames(measurement));
            }}
            pose={measured?.pose}
            missing={measured?.missing}
          />
        )}
        {selectedFrame != undefined && selectedEntry && (
          <OffsetEditor
            frame={selectedFrame}
            parent={selectedEntry.parent}
            resultEditable={selectedCurrentEntry != undefined}
            recorded={{
              position: [
                selectedEntry.translation.x,
                selectedEntry.translation.y,
                selectedEntry.translation.z,
              ],
              rotation: [
                selectedEntry.rotation.x,
                selectedEntry.rotation.y,
                selectedEntry.rotation.z,
                selectedEntry.rotation.w,
              ],
            }}
            offset={frameOffset(offsets, selectedFrame)}
            showOriginal={offsets.showOriginal === true}
            step={config.adjustStep ?? "medium"}
            convention={convention}
            onChange={(offset) => {
              // An attached frame keeps its parent; Reset puts it at the parent's origin
              const parent = frameOffset(offsets, selectedFrame)?.parent;
              setOffsets(
                withFrameOffset(
                  offsets,
                  selectedFrame,
                  parent == undefined ? offset : { ...(offset ?? ZERO_OFFSET), parent },
                ),
              );
            }}
            onDetach={
              selectedEntry.topic === ATTACHED_TOPIC
                ? () => {
                    setOffsets(withFrameOffset(offsets, selectedFrame, undefined));
                    setSelectedFrame(undefined);
                  }
                : undefined
            }
            onShowOriginalChange={({ showOriginal }) => {
              const { showOriginal: _old, ...rest } = offsets;
              setOffsets(showOriginal ? { ...rest, showOriginal } : rest);
            }}
            onStepChange={(adjustStep) => {
              saveConfig({ adjustStep });
            }}
            onClose={() => {
              setSelectedFrame(undefined);
            }}
          />
        )}
      </>
    );
  }

  return (
    <Stack fullHeight overflow="hidden">
      <PanelToolbar />
      {!isPeek && (
        <FilterBar>
          <FilterField label={t("filterFrames")} value={query} onChange={setQuery} />
          {/* Counts the roots too, unlike the frame count below, so not shown next to it all the time */}
          {query.trim() !== "" && <FilterCount shown={matchCount} total={allRows.length} />}
        </FilterBar>
      )}
      <CopyNameMenu label={tMenu("copyFrameName")} />
      {!isPeek && unattached.length > 0 && (
        <div className={classes.unattached} title={t("attach.unattachedHelp")}>
          <span className={classes.warningText}>
            <WarningIcon style={{ fontSize: iconSize.base }} />
            {t("attach.unattachedCount", { count: unattached.length })}
          </span>
          {unattached.map((frame) => (
            <div key={frame} className={classes.unattachedRow} data-copy-name={frame}>
              <span className={classes.unattachedFrame}>{frame}</span>
              <AttachFrame
                frame={frame}
                suggestions={attachSuggestions}
                parents={
                  frameNames.length > 0 ? frameNames : unattached.filter((other) => other !== frame)
                }
                hasRecordedParent={hasRecordedParent}
                onAttach={attach}
              />
            </div>
          ))}
        </div>
      )}
      {body}
    </Stack>
  );
}

/** Takes the height of the rows that are not rendered */
function SpacerRow({ height }: { height: number }): React.JSX.Element {
  return <tr aria-hidden style={{ height, padding: 0, border: 0 }} />;
}

// Rows are rebuilt on every update, so compare them by value: unchanged rows skip rendering.
const FrameTableRow = memo(function FrameTableRowImpl({
  ref,
  index,
  row,
  collapsed,
  onToggle,
  offset,
  adjusted,
  selected,
  onSelect,
  convention,
  measureEnd,
  onMeasure,
  isPeek,
  className,
}: {
  ref: React.Ref<HTMLTableRowElement>;
  /** The row's place among all rows, which the virtualizer reads from the element */
  index: number;
  row: FrameRow;
  collapsed: boolean;
  onToggle: (frame: string) => void;
  /** Offset to apply to the shown values; undefined when not adjusted or showing the original */
  offset: FrameOffset | undefined;
  adjusted: boolean;
  selected: boolean;
  onSelect: (frame: string) => void;
  convention: RotationConvention;
  /** This frame's end of the frame-to-frame measurement, if it is one */
  measureEnd: "from" | "to" | undefined;
  onMeasure: (frame: string, end: "from" | "to") => void;
  /** Without what changes or measures a frame, and with PEEK_COLUMNS */
  isPeek: boolean;
  className?: string;
}) {
  const { t } = useTranslation("transformTree");
  const { t: tThreeDee } = useTranslation("threeDee");
  const measureFromButton = {
    title: usePanelButtonTitle(TRANSFORM_TREE_BUTTONS.measureFrom),
    icon: TRANSFORM_TREE_BUTTONS.measureFrom.icon,
  };
  const measureToButton = {
    title: usePanelButtonTitle(TRANSFORM_TREE_BUTTONS.measureTo),
    icon: TRANSFORM_TREE_BUTTONS.measureTo.icon,
  };
  const { entry: recordedEntry, age, rate } = row;
  const entry = recordedEntry && { ...recordedEntry, ...displayedTransform(recordedEntry, offset) };
  const hasData = !row.notYetPublished && !row.warnings.includes("noData");
  const isSelectable = entry != undefined && !isPeek;

  const details = [
    row.frame,
    ...(entry
      ? [
          t("parent", { parent: entry.parent }),
          t("topic", { topic: entry.topic === ATTACHED_TOPIC ? t("attachedTopic") : entry.topic }),
          t("quaternion", {
            value: [entry.rotation.x, entry.rotation.y, entry.rotation.z, entry.rotation.w]
              .map((value) => value.toFixed(4))
              .join(", "),
          }),
          ...(adjusted
            ? [
                t("adjustedDetails", {
                  xyz: [
                    recordedEntry.translation.x,
                    recordedEntry.translation.y,
                    recordedEntry.translation.z,
                  ]
                    .map((value) => value.toFixed(3))
                    .join(", "),
                }),
              ]
            : []),
          ...(isPeek ? [] : [t("selectToAdjust")]),
          ...(row.notYetPublished ? [t("notYetPublished")] : []),
          ...row.warnings.map((warning) => warningMessage(t, row, warning)),
        ]
      : []),
  ].join("\n");

  const rpy = entry
    ? quatToEulerDegrees(
        [entry.rotation.x, entry.rotation.y, entry.rotation.z, entry.rotation.w],
        convention,
      )
    : undefined;
  const valueClass = cx(
    !hasData && classes.muted,
    hasData && offset != undefined && classes.adjusted,
  );
  const ageText = !row.isStatic && age != undefined ? formatFixed(age, 3) : undefined;
  const rateText = !row.isStatic && rate != undefined ? formatFixed(rate, 1) : undefined;

  return (
    <tr
      ref={ref}
      data-index={index}
      // Counted from 1, after the header
      aria-rowindex={index + 2}
      data-copy-name={row.frame}
      className={cx(
        className,
        isSelectable && classes.selectableRow,
        selected && classes.selectedRow,
        measureEnd != undefined && classes.measureRow,
      )}
      style={
        measureEnd
          ? { boxShadow: `inset 3px 0 ${measureEnd === "from" ? FROM_COLOR : TO_COLOR}` }
          : undefined
      }
      aria-current={selected ? "true" : undefined}
      tabIndex={isSelectable ? 0 : undefined}
      onClick={
        isSelectable
          ? () => {
              onSelect(row.frame);
            }
          : undefined
      }
      onKeyDown={
        isSelectable
          ? (event) => {
              const shortcut = findShortcut(TRANSFORM_TREE_SHORTCUTS, event);
              if (shortcut?.id === "transformTree.closeEditor" && selected) {
                // Handled: keeps a surrounding popover open
                event.preventDefault();
                onSelect(row.frame);
                return;
              }
              // Only the row itself; the collapse button inside handles its own keys
              if (
                event.target === event.currentTarget &&
                shortcut?.id === "transformTree.adjustFrame"
              ) {
                event.preventDefault();
                onSelect(row.frame);
              }
            }
          : undefined
      }
    >
      <td>
        <div className={classes.frameCell}>
          <div
            className={classes.frameLabel}
            style={{ paddingLeft: `calc(${row.depth} * var(--row-indent))` }}
          >
            {row.hasChildren ? (
              <button
                type="button"
                className={classes.toggle}
                aria-label={collapsed ? t("expand") : t("collapse")}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggle(row.frame);
                }}
              >
                {collapsed ? (
                  <ChevronRightIcon style={{ fontSize: iconSize.small }} />
                ) : (
                  <ExpandMoreIcon style={{ fontSize: iconSize.small }} />
                )}
              </button>
            ) : (
              <span className={classes.togglePlaceholder} />
            )}
            <Tooltip title={<span className={classes.multiline}>{details}</span>} placement="right">
              <span
                className={cx(classes.frameName, !entry && classes.root, !hasData && classes.muted)}
              >
                {row.frame}
              </span>
            </Tooltip>
            {measureEnd && (
              <span
                className={classes.measureBadge}
                style={{ color: measureEnd === "from" ? FROM_COLOR : TO_COLOR }}
              >
                {tThreeDee(measureEnd === "from" ? "frameMeasureFromBadge" : "frameMeasureToBadge")}
              </span>
            )}
            {adjusted && <span className={classes.adjustedBadge}>{t("adjusted")}</span>}
            {row.warnings.length > 0 && (
              <FrameWarnings
                text={row.warnings.map((warning) => warningMessage(t, row, warning)).join("\n")}
              />
            )}
          </div>
          <span className={classes.measureActions} data-measure-actions>
            {(isPeek ? [] : (["from", "to"] as const)).map((end) => {
              const button = end === "from" ? measureFromButton : measureToButton;
              return (
                <Tooltip key={end} title={button.title}>
                  <button
                    type="button"
                    className={classes.measureButton}
                    aria-label={button.title}
                    onClick={(event) => {
                      event.stopPropagation();
                      onMeasure(row.frame, end);
                    }}
                  >
                    <button.icon />
                  </button>
                </Tooltip>
              );
            })}
          </span>
        </div>
      </td>
      {/* Values can be wider than their column and get clipped, so the title has the full text. */}
      {[entry?.translation.x, entry?.translation.y, entry?.translation.z].map((value, i) => {
        const text = value != undefined ? formatFixed(value, 3) : undefined;
        return (
          <td key={`t${i}`} title={text} className={cx(valueClass, i === 0 && classes.groupStart)}>
            {text}
          </td>
        );
      })}
      {!isPeek && (
        <>
          {[rpy?.[0], rpy?.[1], rpy?.[2]].map((value, i) => {
            const text = value != undefined ? formatFixed(value, 1) : undefined;
            return (
              <td
                key={`r${i}`}
                title={text}
                className={cx(valueClass, i === 0 && classes.groupStart)}
              >
                {text}
              </td>
            );
          })}
          <td title={ageText} className={cx(valueClass, classes.groupStart)}>
            {row.isStatic ? <span className={classes.staticBadge}>{t("static")}</span> : ageText}
          </td>
          <td title={rateText} className={valueClass}>
            {rateText}
          </td>
        </>
      )}
    </tr>
  );
}, _.isEqual);
