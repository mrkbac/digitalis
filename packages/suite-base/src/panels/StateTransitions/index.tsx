// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { add as addTimes, fromSec } from "@foxglove/rostime";
import { AnnotationOptions } from "chartjs-plugin-annotation";
import * as _ from "lodash-es";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDebounce } from "use-debounce";

import { useDeepMemo, useLatest } from "@digitalis/hooks";
import Log from "@digitalis/log";
import { parseMessagePath } from "@digitalis/message-path";
import {
  configuredFocus,
  useConfiguredFocus,
  useComparedPaths,
} from "@digitalis/suite-base/components/Compare/comparedPaths";
import { PanelVisibleContext } from "@digitalis/suite-base/components/DockPanelContext";
import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { usePathSampleHistory } from "@digitalis/suite-base/components/MessagePathSyntax/usePathSampleHistory";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerPresence } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import Panel from "@digitalis/suite-base/components/Panel";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import { PanelContextMenu } from "@digitalis/suite-base/components/PanelContextMenu";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import {
  type PanelMenuItem,
  toContextMenuItems,
  usePanelMenuItems,
} from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import Stack from "@digitalis/suite-base/components/Stack";
import TimeBasedChart from "@digitalis/suite-base/components/TimeBasedChart";
import { useNoteRangeTopics } from "@digitalis/suite-base/components/panelTopics";
import { PathLegend } from "@digitalis/suite-base/panels/StateTransitions/PathLegend";
import classes from "@digitalis/suite-base/panels/StateTransitions/StateTransitions.module.css";
import { parseCondition } from "@digitalis/suite-base/panels/StateTransitions/condition";
import {
  EMPTY_ITEMS_BY_PATH,
  MAX_SAMPLES_PER_PATH,
  LIVE_REDRAW_MS,
  EMPTY_PATHS,
  EMPTY_TOPICS,
} from "@digitalis/suite-base/panels/StateTransitions/constants";
import {
  PX_PER_Y_UNIT,
  Y_AXIS_MAX,
} from "@digitalis/suite-base/panels/StateTransitions/hooks/constants";
import useChartScalesAndBounds from "@digitalis/suite-base/panels/StateTransitions/hooks/useChartScalesAndBounds";
import {
  hasTopic,
  useConstantItems,
} from "@digitalis/suite-base/panels/StateTransitions/hooks/useConstantItems";
import { useDecodedMessageRange } from "@digitalis/suite-base/panels/StateTransitions/hooks/useDecodedMessageRange";
import { usePanelSettings } from "@digitalis/suite-base/panels/StateTransitions/hooks/usePanelSettings";
import { useStateStepMoments } from "@digitalis/suite-base/panels/StateTransitions/hooks/useStateStepMoments";
import useStateTransitionsData from "@digitalis/suite-base/panels/StateTransitions/hooks/useStateTransitionsData";
import useStateTransitionsDeltaMode from "@digitalis/suite-base/panels/StateTransitions/hooks/useStateTransitionsDeltaMode";
import useStateTransitionsTime from "@digitalis/suite-base/panels/StateTransitions/hooks/useStateTransitionsTime";
import { STATE_TRANSITIONS_SHORTCUTS } from "@digitalis/suite-base/panels/StateTransitions/shortcuts";
import { DeltaOverlay } from "@digitalis/suite-base/panels/shared/DeltaOverlay";
import { computeDeltaDisplay } from "@digitalis/suite-base/panels/shared/deltaMarkers";
import { copyPng, downloadPng } from "@digitalis/suite-base/panels/shared/imageExport";
import { createMeasureModeEscapeHandler } from "@digitalis/suite-base/panels/shared/measureModeEscapeHandler";
import { addPathsDrop } from "@digitalis/suite-base/panels/shared/pathDrop";
import useAppendOnlyKey from "@digitalis/suite-base/panels/shared/useAppendOnlyKey";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { Typography } from "@digitalis/suite-base/ui";
import { shortcutKeyHandlers } from "@digitalis/suite-base/util/keyboardShortcuts";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import { alpha, useTheme } from "@digitalis/theme";

import { STATE_TRANSITIONS_BUTTONS } from "./buttons";
import { chartToPng } from "./chartImage";
import { defaultConfig } from "./settings";
import { laneTextColor } from "./shared";
import { StateTransitionPanelProps } from "./types";

const log = Log.getLogger(__filename);

const DEFAULT_FILE_TITLE = "state_transitions";
const MATCH_EPSILON = 1e-6;
const X_AXIS_HEIGHT_PX = 30;

// Compared recordings get a row each, named by their topic (`/a/…`, `/b/…`)
const sameStyle = () => ({});

/** Mounted StateTransitions panels that have a condition, for scoping the match shortcuts */
const conditionPanels = new Set<symbol>();

function StateTransitions(props: StateTransitionPanelProps) {
  const { config, saveConfig } = useComparedPaths(
    "StateTransitions",
    props.config,
    props.saveConfig,
    sameStyle,
    hasTopic,
  );
  const { paths, [PANEL_TITLE_CONFIG_KEY]: fileTitle = DEFAULT_FILE_TITLE } = config;
  const theme = useTheme();
  const { t } = useTranslation("stateTransitions");
  const { t: tButtons } = useTranslation("panelButtons");
  const playerPresence = useMessagePipeline(selectPlayerPresence);
  const isPlayerPresent =
    playerPresence === PlayerPresence.PRESENT || playerPresence === PlayerPresence.BUFFERING;

  const [focusedPath, setFocusedPath] = useState<undefined | string[]>(undefined);

  const { setMessagePathDropConfig } = usePanelContext();
  useEffect(() => {
    setMessagePathDropConfig(
      addPathsDrop((added) => {
        saveConfig((prevConfig) => ({ ...prevConfig, paths: [...prevConfig.paths, ...added] }));
      }),
    );
  }, [saveConfig, setMessagePathDropConfig]);

  const { startTime, currentTimeSinceStart, endTimeSinceStart } = useStateTransitionsTime();

  const constantItems = useConstantItems(paths);
  const topicPaths = useMemo(() => paths.filter(hasTopic), [paths]);
  const { topics, pathStrings } = useMemo(() => {
    const newPathStrings = topicPaths.map(({ value }) => value);
    const uniqueTopics = new Set<string>();

    for (const pathString of newPathStrings) {
      const parsed = parseMessagePath(pathString);
      if (parsed) {
        uniqueTopics.add(parsed.topicName);
      }
    }

    return {
      topics: [...uniqueTopics],
      pathStrings: newPathStrings,
    };
  }, [topicPaths]);

  // Series with a condition need exact matches even once their samples are thinned.
  const changesPaths = useMemo(
    () => [
      ...new Set(paths.filter((path) => parseCondition(path.condition)).map((path) => path.value)),
    ],
    [paths],
  );

  // Series split into rows need every value of an array, not just how many there are.
  const itemsPaths = useMemo(
    () => [
      ...new Set(
        paths
          .filter(({ arrayExpansion }) => arrayExpansion != undefined && arrayExpansion !== "none")
          .map((path) => path.value),
      ),
    ],
    [paths],
  );

  useNoteRangeTopics(topics);
  const loadedPathsRef = useRef(new Set<string>());
  const decodedMessages = useDecodedMessageRange(
    isPlayerPresent ? topics : EMPTY_TOPICS,
    isPlayerPresent ? pathStrings : EMPTY_PATHS,
    changesPaths,
    itemsPaths,
    loadedPathsRef,
  );

  // When range data is active, skip the live subscription entirely
  // to avoid wasteful current-frame processing and decoding.
  const hasRangeData = useMemo(
    () =>
      decodedMessages.some((block) =>
        pathStrings.some((pathStr) => (block[pathStr]?.size() ?? 0) > 0),
      ),
    [decodedMessages, pathStrings],
  );

  const itemsByPath = usePathSampleHistory(
    hasRangeData ? EMPTY_PATHS : pathStrings,
    MAX_SAMPLES_PER_PATH,
    changesPaths,
    itemsPaths,
  );

  // Publish live chart updates at most every LIVE_REDRAW_MS instead of once per message.
  const [throttledItemsByPath] = useDebounce(itemsByPath, LIVE_REDRAW_MS, {
    maxWait: LIVE_REDRAW_MS,
  });
  const newItemsByPath = useMemo(
    () => ({ ...(hasRangeData ? EMPTY_ITEMS_BY_PATH : throttledItemsByPath), ...constantItems }),
    [constantItems, hasRangeData, throttledItemsByPath],
  );

  useStateStepMoments({
    paths: topicPaths,
    pathStrings,
    itemsPaths,
    recorded: decodedMessages,
    loadedPathsRef,
  });

  const showPoints = config.showPoints === true;

  const { pathState, data, datasetPathIndexes, minY, rows, matchStarts, matchesApproximate } =
    useStateTransitionsData(
      paths,
      startTime,
      newItemsByPath,
      decodedMessages,
      showPoints,
      theme.palette.mode,
    );

  // New data rarely changes these: with many rows, rendering the legend and the settings again took
  // longer than drawing the chart
  const legendRows = useDeepMemo(rows);
  const rowsHeight = rows.reduce((sum, row) => sum + row.span, 0) * PX_PER_Y_UNIT;
  const height = Math.max(80, rowsHeight + X_AXIS_HEIGHT_PX);

  const { databounds, width, sizeRef, sizeElement } = useChartScalesAndBounds(
    currentTimeSinceStart,
    endTimeSinceStart,
    config,
  );

  // Markers reference paths by index, so an existing one being edited/reordered/removed goes stale -
  // appending a brand new path shouldn't reset anything (see useAppendOnlyKey).
  const pathSignatures = useMemo(
    () =>
      paths.map(
        ({ color, value, condition, label, enabled, timestampMethod, arrayExpansion }) =>
          JSON.stringify([
            color,
            value,
            condition,
            label,
            enabled,
            timestampMethod,
            arrayExpansion,
          ]) ?? "",
      ),
    [paths],
  );
  const deltaModeResetKey = useAppendOnlyKey(pathSignatures);
  const deltaMode = useStateTransitionsDeltaMode({
    datasets: data.datasets,
    datasetPathIndexes,
    resetKey: deltaModeResetKey,
  });
  const { markerA, markerB } = deltaMode;

  const messagePipeline = useMessagePipelineGetter();

  const seekToSeconds = useCallback(
    (seconds: number) => {
      const {
        seekPlayback,
        playerState: { activeData: { startTime: start } = {} },
      } = messagePipeline();
      if (!seekPlayback || start == undefined) {
        return;
      }
      seekPlayback(addTimes(start, fromSec(seconds)));
    },
    [messagePipeline],
  );

  const hasCondition = paths.some((path) => parseCondition(path.condition) != undefined);
  // The epsilon absorbs float error after seeking to a match start.
  const now = currentTimeSinceStart ?? 0;
  const matchesSoFar = _.sortedLastIndex(matchStarts, now + MATCH_EPSILON);
  const previousMatch = matchStarts[_.sortedIndex(matchStarts, now - MATCH_EPSILON) - 1];
  const nextMatch = matchStarts[matchesSoFar];

  const seekToNextMatch = useCallback(() => {
    if (nextMatch != undefined) {
      seekToSeconds(nextMatch);
    }
  }, [nextMatch, seekToSeconds]);

  const seekToPreviousMatch = useCallback(() => {
    if (previousMatch != undefined) {
      seekToSeconds(previousMatch);
    }
  }, [previousMatch, seekToSeconds]);

  // With several condition panels open, N / Shift+N only seek in the hovered one
  const hovered = useRef(false);
  const panelKey = useRef(Symbol());
  useEffect(() => {
    if (!hasCondition) {
      return;
    }
    const key = panelKey.current;
    conditionPanels.add(key);
    return () => {
      conditionPanels.delete(key);
    };
  }, [hasCondition]);
  const ownsMatchKeys = useCallback(() => conditionPanels.size <= 1 || hovered.current, []);

  const panelVisible = useContext(PanelVisibleContext);
  const keyDownHandlers = useMemo(
    () =>
      shortcutKeyHandlers(STATE_TRANSITIONS_SHORTCUTS, {
        "stateTransitions.exitMeasure": createMeasureModeEscapeHandler(deltaMode),
        ...(hasCondition && {
          "stateTransitions.next": () => {
            if (!ownsMatchKeys()) {
              return false;
            }
            seekToNextMatch();
            return true;
          },
          "stateTransitions.previous": () => {
            if (!ownsMatchKeys()) {
              return false;
            }
            seekToPreviousMatch();
            return true;
          },
        }),
      }),
    [deltaMode, hasCondition, ownsMatchKeys, seekToNextMatch, seekToPreviousMatch],
  );

  const onClick = useCallback(
    (seekSeconds: number) => {
      if (deltaMode.active) {
        deltaMode.handleChartClick(seekSeconds);
        return;
      }

      seekToSeconds(seekSeconds);
    },
    [deltaMode, seekToSeconds],
  );

  const annotations = useMemo((): AnnotationOptions[] => {
    const markerAnnotation = (value: number, content: string): AnnotationOptions => ({
      type: "line",
      scaleID: "x",
      value,
      borderColor: alpha(theme.palette.error.main, 0.6),
      borderWidth: 2,
      borderDash: [6, 4],
      label: {
        display: true,
        content,
        position: "start",
        backgroundColor: alpha(theme.palette.error.main, 0.15),
        color: theme.palette.error.main,
        font: { size: 10 },
      },
    });

    return [
      ...(markerA ? [markerAnnotation(markerA.xValue, t("markerA"))] : []),
      ...(markerB ? [markerAnnotation(markerB.xValue, t("markerB"))] : []),
    ];
  }, [markerA, markerB, t, theme.palette.error.main]);

  const overlayData = useMemo(() => {
    if (!deltaMode.active) {
      return undefined;
    }

    const primaryA = markerA?.seriesValues[0];
    const primaryB = markerB?.seriesValues[0];
    const markerAColor = primaryA ? paths[primaryA.configIndex]?.color : undefined;
    const markerBColor = primaryB ? paths[primaryB.configIndex]?.color : undefined;

    return {
      xValueA: markerA?.xValue,
      xValueB: markerB?.xValue,
      yValueA: primaryA?.value,
      yValueB: primaryB?.value,
      markerAColor,
      markerBColor,
      delta: computeDeltaDisplay(markerA, markerB),
    };
  }, [deltaMode.active, markerA, markerB, paths]);

  // Settings edit the configured paths, not one per compared recording
  const configuredPathState = useDeepMemo(
    useMemo(
      () =>
        props.config.paths.map((path, index) => ({
          path,
          isArray: pathState.some(
            (state, expandedIndex) =>
              state.isArray &&
              configuredFocus(["paths", String(expandedIndex)], config.paths)?.[1] ===
                String(index),
          ),
        })),
      [config.paths, pathState, props.config.paths],
    ),
  );
  usePanelSettings(
    props.config,
    props.saveConfig,
    configuredPathState,
    useConfiguredFocus(focusedPath, config.paths),
  );

  // Read when an action runs: new data must not replace the menu under a finger held down
  const latestImage = useLatest({ paths, rows, theme });
  const getMenuItems = useCallback((): PanelMenuItem[] => {
    const run = (action: (png: Promise<Blob>) => Promise<void>) => () => {
      const chart = sizeElement?.querySelector("canvas");
      if (!chart) {
        return;
      }
      const { theme: currentTheme, ...image } = latestImage.current;
      const { palette, typography } = currentTheme;
      const png = chartToPng(chart, {
        ...image,
        background: palette.background.paper,
        textColor: palette.text.primary,
        fontFamily: typography.fontFamily,
        laneTextColor: (color) => laneTextColor(color, palette.mode),
      });
      action(png).catch((error: unknown) => {
        log.error(error);
      });
    };
    const disabled = paths.length === 0;
    return [
      { button: STATE_TRANSITIONS_BUTTONS.copyImage, disabled, onClick: run(copyPng) },
      {
        button: STATE_TRANSITIONS_BUTTONS.savePng,
        disabled,
        onClick: run(async (png) => {
          await downloadPng(png, `${fileTitle}.png`);
        }),
      },
    ];
  }, [fileTitle, latestImage, paths.length, sizeElement]);
  usePanelMenuItems(getMenuItems);
  const getContextMenuItems = useCallback(
    () => toContextMenuItems(getMenuItems(), (button) => tButtons(`${button.id}.title`)),
    [getMenuItems, tButtons],
  );

  // The panel renders on every playback tick; the toolbar is the same element until one of its
  // values changes, so it doesn't.
  const hasPreviousMatch = previousMatch != undefined;
  const hasNextMatch = nextMatch != undefined;
  const matchCount = matchStarts.length;
  const { active: isMeasuring, toggleActive: toggleMeasuring } = deltaMode;
  const [resetView, setResetView] = useState<(() => void) | undefined>(undefined);
  const onResetChange = useCallback((reset: (() => void) | undefined) => {
    setResetView(() => reset);
  }, []);
  const toolbar = useMemo(
    () => (
      <PanelToolbar
        additionalIcons={
          <>
            {hasCondition && (
              <>
                <PanelIconButton
                  button={STATE_TRANSITIONS_BUTTONS.previousMatch}
                  onClick={seekToPreviousMatch}
                  disabled={!hasPreviousMatch}
                  data-testid="state-transitions-previous-match"
                />
                <Typography
                  variant="caption"
                  data-testid="state-transitions-match-count"
                  color="textSecondary"
                  title={matchesApproximate ? t("matchesApproximate") : undefined}
                >
                  {matchesApproximate && "≈"}
                  {matchesSoFar}/{matchCount}
                </Typography>
                <PanelIconButton
                  button={STATE_TRANSITIONS_BUTTONS.nextMatch}
                  onClick={seekToNextMatch}
                  disabled={!hasNextMatch}
                  data-testid="state-transitions-next-match"
                />
              </>
            )}
            <PanelIconButton
              button={STATE_TRANSITIONS_BUTTONS.resetView}
              disabled={resetView == undefined}
              onClick={resetView}
              data-testid="state-transitions-reset-view"
            />
            <PanelIconButton
              button={STATE_TRANSITIONS_BUTTONS.measure}
              aria-pressed={isMeasuring}
              color={isMeasuring ? "primary" : "default"}
              onClick={toggleMeasuring}
              data-testid="state-transitions-measure-mode-toggle"
            />
          </>
        }
      />
    ),
    [
      hasCondition,
      hasNextMatch,
      hasPreviousMatch,
      isMeasuring,
      matchCount,
      matchesApproximate,
      matchesSoFar,
      resetView,
      seekToNextMatch,
      seekToPreviousMatch,
      t,
      toggleMeasuring,
    ],
  );

  return (
    <Stack
      flexGrow={1}
      overflow="hidden"
      style={{ zIndex: 0 }}
      onPointerEnter={() => {
        hovered.current = true;
      }}
      onPointerLeave={() => {
        hovered.current = false;
      }}
    >
      {toolbar}
      <PanelContextMenu getItems={getContextMenuItems} />
      <Stack fullWidth fullHeight flex="auto" overflowX="hidden" overflowY="auto">
        <div className={classes.chartWrapper} ref={sizeRef}>
          <TimeBasedChart
            isSynced={config.isSynced}
            width={width ?? 0}
            height={height}
            datasets={data.datasets}
            dataBounds={databounds}
            onResetChange={onResetChange}
            minY={minY ?? Number.MIN_SAFE_INTEGER}
            maxY={Y_AXIS_MAX}
            xAxisLabel={config.xAxisLabel}
            annotations={annotations}
            onClick={onClick}
            currentTime={currentTimeSinceStart}
          />
          <PathLegend
            paths={paths}
            rows={legendRows}
            setFocusedPath={setFocusedPath}
            saveConfig={saveConfig}
          />
          {overlayData && (
            <div className={classes.deltaOverlayWrapper} data-testid="delta-overlay-wrapper">
              <DeltaOverlay
                deltaRowLabel={t("delta")}
                xColumnLabel={t("labels.timestamp")}
                yColumnLabel={t("value")}
                markerALabel={t("markerA")}
                markerBLabel={t("markerB")}
                markerAColor={overlayData.markerAColor}
                markerBColor={overlayData.markerBColor}
                xValueA={overlayData.xValueA}
                xValueB={overlayData.xValueB}
                yValueA={overlayData.yValueA}
                yValueB={overlayData.yValueB}
                deltaX={overlayData.delta.deltaX}
                deltaY={overlayData.delta.deltaY}
                onRemoveMarkerA={deltaMode.removeMarkerA}
                onRemoveMarkerB={deltaMode.removeMarkerB}
              />
            </div>
          )}
        </div>
      </Stack>
      {/* A hidden panel may hold batched, outdated matches: only the visible one answers */}
      {panelVisible && <KeyListener global keyDownHandlers={keyDownHandlers} />}
    </Stack>
  );
}

export default Panel(
  Object.assign(StateTransitions, {
    panelType: "StateTransitions",
    defaultConfig,
  }),
);
