// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useDataSourceInfo } from "@digitalis/suite-base/PanelAPI";
import { ContributeCommandsContext } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { FilterBar, FilterField } from "@digitalis/suite-base/components/FilterBar";
import { useGoToStore } from "@digitalis/suite-base/components/GoTo/store";
import { filterLiteral } from "@digitalis/suite-base/components/MessagePathSyntax/stringifyRosPath";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectIsPlaying } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import Stack from "@digitalis/suite-base/components/Stack";
import { MessagePathName } from "@digitalis/suite-base/components/TopicName";
import DiffStats from "@digitalis/suite-base/panels/RawMessages/DiffStats";
import MaybeCollapsedValue from "@digitalis/suite-base/panels/RawMessages/MaybeCollapsedValue";
import Metadata from "@digitalis/suite-base/panels/RawMessages/Metadata";
import ObjectSummary from "@digitalis/suite-base/panels/RawMessages/ObjectSummary";
import { StepButtons } from "@digitalis/suite-base/panels/RawMessages/StepButtons";
import { Toolbar } from "@digitalis/suite-base/panels/RawMessages/Toolbar";
import Value from "@digitalis/suite-base/panels/RawMessages/Value";
import { VirtualizedTree } from "@digitalis/suite-base/panels/RawMessages/VirtualizedTree";
import { CUSTOM_METHOD } from "@digitalis/suite-base/panels/RawMessages/constants";
import getDiff from "@digitalis/suite-base/panels/RawMessages/getDiff";
import classes from "@digitalis/suite-base/panels/RawMessages/index.StylesRawMessages.module.css";
import { buildSettingsTree } from "@digitalis/suite-base/panels/RawMessages/settings";
import { RAW_MESSAGES_SHORTCUTS } from "@digitalis/suite-base/panels/RawMessages/shortcuts";
import {
  diffLabels,
  DiffObject,
  PropsRawMessages,
  TreeNode,
} from "@digitalis/suite-base/panels/RawMessages/types";
import { useValueRenderer } from "@digitalis/suite-base/panels/RawMessages/useRenderers";
import { useSharedRawMessagesLogic } from "@digitalis/suite-base/panels/RawMessages/useSharedRawMessagesLogic";
import {
  dataWithoutWrappingArray,
  getSingleValue,
  getValueLabels,
  getValueString,
  isSingleElemArray,
  handleStepKeyDown,
} from "@digitalis/suite-base/panels/RawMessages/utils";
import { usePanelSettingsTreeUpdate } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { Typography } from "@digitalis/suite-base/ui";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

/** Opens the "Go to" box with the shown value, which typing replaces, e.g. by `> 80` */
function goToValue(path: string, value: unknown): void {
  const literal = filterLiteral(value);
  const text = literal != undefined ? `${path} == ${literal}` : `${path} `;
  useGoToStore.getState().show({ text, selection: { start: path.length + 1, end: text.length } });
}

const RawMessages = (props: PropsRawMessages): React.JSX.Element => {
  const { config, saveConfig } = props;
  const { openSiblingPanel } = usePanelContext();
  const { topicPath, diffMethod, diffTopicPath, diffEnabled, showFullMessageForDiff, fontSize } =
    config;
  const { datatypes } = useDataSourceInfo();
  const isPlaying = useMessagePipeline(selectIsPlaying);

  const {
    topic,
    rootStructureItem,
    baseItem,
    diffItem,
    isExpanded,
    onToggleExpand,
    canExpandAll,
    onTopicPathChange,
    onDiffTopicPathChange,
    onToggleDiff,
    onToggleExpandAll,
    canStep,
    canStepPrevious,
    canStepNext,
    onStepPrevious,
    onStepNext,
  } = useSharedRawMessagesLogic({
    config,
    saveConfig,
  });
  // Stable while playing so the memoized step buttons skip the message ticks.
  const stepping = useMemo(
    () => ({ canStepPrevious, canStepNext, onStepPrevious, onStepNext }),
    [canStepPrevious, canStepNext, onStepPrevious, onStepNext],
  );

  const [search, setSearch] = useState<string | undefined>();
  const onToggleSearch = useCallback(() => {
    setSearch((old) => (old == undefined ? "" : undefined));
  }, []);

  // Not in a guide's demo, whose data the app's box knows nothing of
  const isApp = useContext(ContributeCommandsContext);
  const valueRenderer = useValueRenderer({
    onGoTo: canStep && isApp ? goToValue : undefined,
    datatypes,
    hoverObserverClassName: classes.hoverObserver!,
    onTopicPathChange,
    openSiblingPanel,
  });

  // Remember the previously shown message so changed values can be highlighted while stepping.
  const data = useMemo(
    () => baseItem && dataWithoutWrappingArray(baseItem.queriedData.map(({ value }) => value)),
    [baseItem],
  );
  const diffData = useMemo(
    () => diffItem && dataWithoutWrappingArray(diffItem.queriedData.map(({ value }) => value)),
    [diffItem],
  );
  const diff = useMemo(
    () =>
      diffEnabled
        ? getDiff({ before: data, after: diffData, idLabel: undefined, showFullMessageForDiff })
        : {},
    [data, diffData, diffEnabled, showFullMessageForDiff],
  );
  const shownRef = useRef<{ event: unknown; data: unknown; topicPath: string }>(undefined);
  const previousDataRef = useRef<unknown>(undefined);
  if (shownRef.current?.event !== baseItem?.messageEvent) {
    previousDataRef.current =
      shownRef.current?.topicPath === topicPath ? shownRef.current.data : undefined;
    shownRef.current = baseItem ? { event: baseItem.messageEvent, data, topicPath } : undefined;
  }

  const hideWrappingArray =
    baseItem?.queriedData.length === 1 && typeof baseItem.queriedData[0]?.value === "object";

  // Stable across playback ticks so the memoized VirtualizedTree can skip re-rendering.
  const renderValue = useCallback(
    (node: TreeNode): React.ReactNode => {
      if (diffEnabled) {
        if (node.isExpandable) {
          // Items matched by an id field show that id (from DiffStats) instead of a preview.
          const hasId = diffLabels.ID.labelText in (node.value as DiffObject);
          return (
            <>
              {!hasId && <ObjectSummary value={node.value} />}
              <DiffStats data={node.value as DiffObject} />
            </>
          );
        }
        // Changed leaves already hold a formatted "before -> after" string.
        const label =
          node.diffStatus === "changed" ? String(node.value) : getValueString(node.value);
        const { arrLabel, itemLabel } = getValueLabels({
          constantName: undefined,
          label,
          itemValue: node.value,
          keyPath: [],
        });
        return (
          <Value
            arrLabel={arrLabel}
            basePath=""
            itemLabel={itemLabel}
            itemValue={node.value}
            valueAction={undefined}
            onTopicPathChange={onTopicPathChange}
            openSiblingPanel={openSiblingPanel}
          />
        );
      }

      return valueRenderer(
        rootStructureItem,
        hideWrappingArray ? [data] : (data as unknown[]),
        baseItem?.queriedData ?? [],
        getValueString(node.value),
        node.value,
        ...node.keyPath,
        ...(hideWrappingArray ? [0] : []),
      );
    },
    [
      baseItem,
      data,
      diffEnabled,
      hideWrappingArray,
      onTopicPathChange,
      openSiblingPanel,
      rootStructureItem,
      valueRenderer,
    ],
  );

  const renderOutput = () => {
    if (topicPath.length === 0) {
      return <EmptyState>No topic selected</EmptyState>;
    }
    if (diffEnabled && diffMethod === CUSTOM_METHOD && (!baseItem || !diffItem)) {
      return (
        <EmptyState>
          Waiting to diff next messages from &quot;
          <MessagePathName path={topicPath} />
          &quot; and &quot;
          <MessagePathName path={diffTopicPath} />
          &quot;
        </EmptyState>
      );
    }

    if (!baseItem) {
      return (
        <>
          {canStep && (
            // Keep the step buttons reachable before the first message, e.g. to jump to it.
            <Stack direction="row" alignItems="center" paddingInline={1} paddingBlockStart={0.75}>
              <Typography variant="caption" color="textSecondary">
                No message yet
              </Typography>
              <StepButtons stepping={stepping} />
            </Stack>
          )}
          <EmptyState>Waiting for next message…</EmptyState>
        </>
      );
    }

    const { messageEvent, queriedData } = baseItem;

    const shouldDisplaySingleVal =
      (data != undefined && typeof data !== "object") ||
      (isSingleElemArray(data) && data[0] != undefined && typeof data[0] !== "object");

    const singleVal = getSingleValue(data, queriedData);

    const renderContent = () => {
      if (shouldDisplaySingleVal) {
        return (
          <Typography
            variant="body1"
            style={{ wordWrap: "break-word", fontSize, whiteSpace: "pre-wrap" }}
          >
            <MaybeCollapsedValue itemLabel={String(singleVal)} />
          </Typography>
        );
      }

      if (diffEnabled && _.isEmpty(diff)) {
        return <EmptyState>No difference found</EmptyState>;
      }

      return (
        <VirtualizedTree
          data={diffEnabled ? diff : data}
          diff={diffEnabled}
          isExpanded={isExpanded}
          onToggleExpand={onToggleExpand}
          fontSize={fontSize}
          renderValue={renderValue}
          search={search}
          previousData={isPlaying ? undefined : previousDataRef.current}
        />
      );
    };

    return (
      <Stack
        className={classes.topic}
        flex="auto"
        overflowX="hidden"
        paddingLeft={0.75}
        data-testid="panel-scroll-container"
      >
        <Metadata
          data={data}
          diffData={diffData}
          diff={diff}
          message={messageEvent}
          {...(topic ? { datatype: topic.schemaName } : undefined)}
          {...(diffItem ? { diffMessage: diffItem.messageEvent } : undefined)}
          {...(canStep ? { stepping } : undefined)}
        />
        {renderContent()}
      </Stack>
    );
  };

  const updatePanelSettingsTree = usePanelSettingsTreeUpdate();
  useEffect(() => {
    updatePanelSettingsTree({
      actionHandler: (action) => {
        if (action.action !== "update") {
          return;
        }
        const { path, value } = action.payload;
        if (path[0] === "general" && path[1] === "fontSize") {
          saveConfig({ fontSize: typeof value === "number" ? value : undefined });
        }
      },
      nodes: buildSettingsTree(fontSize),
    });
  }, [fontSize, saveConfig, updatePanelSettingsTree]);

  return (
    // A focusable div (Stack has no event props) so the shortcuts work while the panel has focus.
    <div
      tabIndex={-1}
      className={classes.root}
      onKeyDown={(event) => {
        if (findShortcut(RAW_MESSAGES_SHORTCUTS, event)?.id === "rawMessages.search") {
          event.preventDefault();
          setSearch((old) => old ?? "");
          return;
        }
        if (canStep) {
          handleStepKeyDown(event, stepping);
        }
      }}
    >
      <Toolbar
        canExpandAll={canExpandAll}
        diffEnabled={diffEnabled}
        diffMethod={diffMethod}
        diffTopicPath={diffTopicPath}
        onDiffTopicPathChange={onDiffTopicPathChange}
        onToggleDiff={onToggleDiff}
        onToggleExpandAll={onToggleExpandAll}
        onTopicPathChange={onTopicPathChange}
        saveConfig={saveConfig}
        showFullMessageForDiff={showFullMessageForDiff}
        topicPath={topicPath}
        searchOpen={search != undefined}
        onToggleSearch={onToggleSearch}
      />
      {search != undefined && (
        <FilterBar>
          <FilterField
            autoFocus
            label="Search fields and values"
            value={search}
            onChange={setSearch}
            onClose={onToggleSearch}
          />
        </FilterBar>
      )}
      {renderOutput()}
    </div>
  );
};

export default RawMessages;
