// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useVirtualizer } from "@tanstack/react-virtual";
import {
  MouseEvent,
  Suspense,
  lazy,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useDebounce } from "use-debounce";

import { filterMap } from "@digitalis/den/collection";
import { useLatest, useSessionStorageValue } from "@digitalis/hooks";
import { quoteTopicNameIfNeeded } from "@digitalis/message-path";
import { useDataSourceInfo } from "@digitalis/suite-base/PanelAPI";
import { DirectTopicStatsUpdater } from "@digitalis/suite-base/components/DirectTopicStatsUpdater";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerPresence } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import SearchBar from "@digitalis/suite-base/components/SearchBar/SearchBar";
import { SKELETON_ITEMS } from "@digitalis/suite-base/components/TopicList/constants";
import { getDraggedMessagePath } from "@digitalis/suite-base/components/TopicList/getDraggedMessagePath";
import { useElementSize } from "@digitalis/suite-base/hooks/useElementSize";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { MessagePathSelectionProvider } from "@digitalis/suite-base/services/messagePathDragging/MessagePathSelectionProvider";
import {
  List,
  ListItem,
  ListItemText,
  PopoverPosition,
  Skeleton,
  ToggleButton,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@digitalis/suite-base/ui";
import { fontSize, iconSize } from "@digitalis/theme";
import {
  ChevronRightIcon,
  ExpandMoreIcon,
  FolderIcon,
  SearchIcon,
  TreeIcon,
} from "@digitalis/theme/src/icons";

import { MessagePathRow } from "./MessagePathRow";
import { SelectedTopicKeys } from "./SelectedTopicKeys";
import { TopicFilesPopover } from "./TopicFilesPopover";
import classes from "./TopicList.module.css";
import { TopicPeek } from "./TopicPeek";
import { TopicRow } from "./TopicRow";
import rowClasses from "./TopicRow.module.css";
import { UnfoldedValuesProvider } from "./UnfoldedValues";
import { groupTopicListItems, TopicListRow } from "./groupTopicListItems";
import { useTopicFiles } from "./topicFiles";
import { unfoldTopics } from "./unfoldTopics";
import { useMultiSelection } from "./useMultiSelection";
import { useOpenMessagePathsInPanel, usePrefetchOpenInSchemas } from "./useOpenMessagePathsInPanel";
import { usePanelNamesByTopic } from "./usePanelNamesByTopic";
import { useTopicListSearch } from "./useTopicListSearch";

// Only needed on right-click: kept out of the startup bundle
const ContextMenu = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/TopicList/ContextMenu")).ContextMenu,
}));

export function TopicList(): React.JSX.Element {
  const { t } = useTranslation("topicList");
  const [undebouncedFilterText, setFilterText] = useState<string>("");
  const [debouncedFilterText] = useDebounce(undebouncedFilterText, 50);
  const onClear = () => {
    setFilterText("");
  };

  const playerPresence = useMessagePipeline(selectPlayerPresence);
  const { topics, datatypes } = useDataSourceInfo();

  const scrollRef = useRef<HTMLDivElement>(null);

  const searchItems = useTopicListSearch({
    topics,
    datatypes,
    filterText: debouncedFilterText,
  });

  const [treeModeValue, setTreeModeValue] = useSessionStorageValue("topicList.treeMode");
  const treeMode = treeModeValue === "true";
  // Namespaces whose state differs from the default: collapsed without a filter, open with one.
  // A new filter reopens everything it matches.
  const [toggled, setToggled] = useState({ filter: "", keys: new Set<string>() });
  const toggledKeys = toggled.filter === debouncedFilterText ? toggled.keys : undefined;
  // A new filter starts folded, so that it shows what it found; without it all is as before
  const [unfolded, setUnfolded] = useState({ filter: "", found: noPaths, all: noPaths });
  const unfoldedPaths =
    debouncedFilterText === ""
      ? unfolded.all
      : unfolded.filter === debouncedFilterText
        ? unfolded.found
        : noPaths;
  const toggleUnfolded = useCallback(
    (path: string) => {
      const paths = new Set(unfoldedPaths);
      if (!paths.delete(path)) {
        paths.add(path);
      }
      setUnfolded((previous) =>
        debouncedFilterText === ""
          ? { ...previous, all: paths }
          : { ...previous, filter: debouncedFilterText, found: paths },
      );
    },
    [unfoldedPaths, debouncedFilterText],
  );
  const groupedItems: TopicListRow[] = useMemo(
    () =>
      treeMode
        ? groupTopicListItems(
            searchItems,
            (key) => (toggledKeys?.has(key) ?? false) !== (debouncedFilterText !== ""),
          )
        : searchItems,
    [treeMode, searchItems, toggledKeys, debouncedFilterText],
  );
  const treeItems = useMemo(
    () => unfoldTopics(groupedItems, datatypes, (path) => unfoldedPaths.has(path)),
    [groupedItems, datatypes, unfoldedPaths],
  );
  const unfoldedTopics = useMemo(
    () =>
      filterMap(treeItems, (row) =>
        row.type === "topic" && row.unfolding === "unfolded" ? row.item.item.name : undefined,
      ),
    [treeItems],
  );
  const toggleNamespace = useCallback(
    (key: string) => {
      const keys = new Set(toggledKeys);
      if (!keys.delete(key)) {
        keys.add(key);
      }
      setToggled({ filter: debouncedFilterText, keys });
    },
    [toggledKeys, debouncedFilterText],
  );
  const { selectedIndexes, onSelect, getSelectedIndexes } = useMultiSelection(treeItems);
  const soleSelectedItem =
    selectedIndexes.size === 1 ? treeItems[selectedIndexes.values().next().value!] : undefined;
  const soleSelectedTopic =
    soleSelectedItem?.type === "topic" ? soleSelectedItem.item.item.name : undefined;

  const isTouch = useMediaQuery("(pointer: coarse)");
  const { width: listWidth = 0, ref: listRef } = useElementSize<HTMLDivElement>();
  const density = isTouch ? "touch" : listWidth >= ONE_LINE_MIN_WIDTH ? "oneLine" : "twoLines";
  const isOneLine = density === "oneLine";
  const getItemKey = useCallback(
    (index: number) => `${index}:${treeItems[index]?.type}`,
    // The virtualizer re-reads all row heights when this function changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [treeItems, density],
  );
  const virtualizer = useVirtualizer({
    count: treeItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => rowHeight(treeItems[index], density),
    getItemKey,
    overscan: 10,
  });

  // Rows of another height would leave other topics in view: keep the first one where it is
  const firstRow = useRef({ index: 0, density });
  useLayoutEffect(() => {
    if (firstRow.current.density !== density) {
      virtualizer.scrollToIndex(firstRow.current.index, { align: "start" });
    }
    firstRow.current = { index: virtualizer.range?.startIndex ?? 0, density };
  });

  const [contextMenuState, setContextMenuState] = useState<
    { position: PopoverPosition; items: DraggedMessagePath[] } | undefined
  >(undefined);

  const topicFiles = useTopicFiles();
  const panelNamesByTopic = usePanelNamesByTopic();
  const [filesMenu, setFilesMenu] = useState<
    { topic: string; position: PopoverPosition } | undefined
  >(undefined);
  const filesMenuFiles = filesMenu && topicFiles.get(filesMenu.topic);

  const latestTreeItems = useLatest(treeItems);

  const getSelectedItemsAsDraggedMessagePaths = useCallback(() => {
    return filterMap(
      Array.from(getSelectedIndexes()).sort((a, b) => a - b),
      (index): DraggedMessagePath | undefined => {
        const item = latestTreeItems.current[index];
        return item && item.type !== "namespace" ? getDraggedMessagePath(item) : undefined;
      },
    );
  }, [getSelectedIndexes, latestTreeItems]);

  const openMenu = useCallback(
    (position: PopoverPosition, index: number) => {
      const latestSelectedIndexes = getSelectedIndexes();
      // Select only the clicked item if it was not already selected
      if (!latestSelectedIndexes.has(index)) {
        onSelect({ index, modKey: false, shiftKey: false });
      }
      setContextMenuState({ position, items: getSelectedItemsAsDraggedMessagePaths() });
    },
    [getSelectedIndexes, getSelectedItemsAsDraggedMessagePaths, onSelect],
  );

  const handleContextMenu = useCallback(
    (event: MouseEvent, index: number) => {
      event.preventDefault();
      openMenu({ left: event.clientX, top: event.clientY }, index);
    },
    [openMenu],
  );

  const handleOpenInPanelClick = useCallback(
    (event: MouseEvent<HTMLElement>, index: number) => {
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      openMenu({ left: rect.left, top: rect.bottom }, index);
    },
    [openMenu],
  );

  const openMessagePathsInPanel = useOpenMessagePathsInPanel();
  const handleDoubleClick = useCallback(() => {
    // The two clicks before the double-click already updated the selection
    void openMessagePathsInPanel(getSelectedItemsAsDraggedMessagePaths());
  }, [getSelectedItemsAsDraggedMessagePaths, openMessagePathsInPanel]);

  // Load the panels' schemas before the first right-click or double-click needs them
  const prefetchOpenInSchemas = usePrefetchOpenInSchemas();

  const handleContextMenuClose = useCallback(() => {
    setContextMenuState(undefined);
  }, []);

  const renderRow = useCallback(
    (index: number, key: React.Key, baseStyle: React.CSSProperties): React.JSX.Element | null => {
      const treeItem = treeItems[index]!;
      if (treeItem.type === "namespace") {
        return (
          <NamespaceRow
            key={key}
            style={baseStyle}
            row={treeItem}
            onToggle={() => {
              toggleNamespace(treeItem.key);
            }}
          />
        );
      }
      const selected = selectedIndexes.has(index);
      const style =
        treeItem.depth == undefined
          ? baseStyle
          : { ...baseStyle, paddingLeft: indentPx(treeItem.depth) };
      const onClick = (event: React.MouseEvent) => {
        event.preventDefault();
        onSelect({
          index,
          modKey: event.metaKey || event.ctrlKey,
          shiftKey: event.shiftKey,
        });
      };
      switch (treeItem.type) {
        case "topic":
          return (
            <TopicRow
              key={key}
              style={style}
              topicResult={treeItem.item}
              panelNames={panelNamesByTopic.get(treeItem.item.item.name)}
              unfolding={treeItem.unfolding}
              onToggleUnfolded={() => {
                toggleUnfolded(quoteTopicNameIfNeeded(treeItem.item.item.name));
              }}
              label={treeItem.label}
              selected={selected}
              isOneLine={isOneLine}
              isOnlySelected={selected && selectedIndexes.size === 1}
              onClick={onClick}
              onDoubleClick={handleDoubleClick}
              onContextMenu={(event) => {
                handleContextMenu(event, index);
              }}
              onOpenInPanelClick={(event) => {
                handleOpenInPanelClick(event, index);
              }}
              files={topicFiles.get(treeItem.item.item.name)}
              onFilesClick={(event) => {
                event.stopPropagation();
                const rect = event.currentTarget.getBoundingClientRect();
                setFilesMenu({
                  topic: treeItem.item.item.name,
                  position: { left: rect.left, top: rect.bottom },
                });
              }}
            />
          );
        case "schema":
          return (
            <MessagePathRow
              key={key}
              style={style}
              messagePathResult={treeItem.item}
              label={treeItem.label}
              keys={treeItem.keys}
              unfolding={treeItem.unfolding}
              onToggleUnfolded={() => {
                toggleUnfolded(treeItem.item.item.fullPath);
              }}
              selected={selected}
              onClick={onClick}
              onDoubleClick={handleDoubleClick}
              onContextMenu={(event) => {
                handleContextMenu(event, index);
              }}
            />
          );
      }
      return null;
    },
    [
      handleContextMenu,
      handleDoubleClick,
      handleOpenInPanelClick,
      isOneLine,
      onSelect,
      panelNamesByTopic,
      selectedIndexes,
      toggleNamespace,
      toggleUnfolded,
      topicFiles,
      treeItems,
    ],
  );

  if (playerPresence === PlayerPresence.NOT_PRESENT) {
    return <EmptyState>{t("noDataSourceSelected")}</EmptyState>;
  }

  if (playerPresence === PlayerPresence.ERROR) {
    return <EmptyState>{t("anErrorOccurred")}</EmptyState>;
  }

  if (playerPresence === PlayerPresence.INITIALIZING) {
    return (
      <>
        <header className={classes.filterBar}>
          <SearchBar
            disabled
            variant="filled"
            fullWidth
            placeholder={t("waitingForData")}
            slotProps={{
              input: {
                size: "small",
                startAdornment: <SearchIcon fontSize="small" />,
              },
            }}
          />
        </header>
        <List dense disablePadding>
          {SKELETON_ITEMS.map((id) => (
            <ListItem divider key={id}>
              <ListItemText
                className={classes.skeletonText}
                primary={<Skeleton animation={false} width="20%" />}
                secondary={<Skeleton animation="wave" width="55%" />}
                slotProps={{ secondary: { variant: "caption" } }}
              />
            </ListItem>
          ))}
        </List>
      </>
    );
  }

  return (
    <MessagePathSelectionProvider getSelectedItems={getSelectedItemsAsDraggedMessagePaths}>
      <div ref={listRef} className={classes.root} onPointerEnter={prefetchOpenInSchemas}>
        <div className={classes.searchRow}>
          <SearchBar
            id="topic-filter"
            placeholder={t("searchBarPlaceholder")}
            onChange={(event) => {
              setFilterText(event.target.value);
            }}
            value={undebouncedFilterText}
            showClearIcon={!!debouncedFilterText}
            onClear={onClear}
          />
          <Tooltip title={t("groupTopicsByName")}>
            <ToggleButton
              size="small"
              value="tree"
              selected={treeMode}
              aria-label={t("groupTopicsByName")}
              className={classes.treeToggle}
              onChange={() => {
                setTreeModeValue(treeMode ? undefined : "true");
              }}
            >
              <TreeIcon fontSize="small" />
            </ToggleButton>
          </Tooltip>
        </div>
        {treeItems.length > 0 ? (
          // Focusable, so clicking a row focuses the list and its keys (N / Shift+N) apply
          <div
            ref={scrollRef}
            tabIndex={-1}
            style={{
              flex: "1 1 100%",
              overflowY: "auto",
              scrollbarGutter: "stable",
              outline: "none",
            }}
          >
            <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
              <UnfoldedValuesProvider topics={unfoldedTopics}>
                {virtualizer.getVirtualItems().map((virtualRow) =>
                  renderRow(virtualRow.index, virtualRow.key, {
                    position: "absolute",
                    left: 0,
                    width: "100%",
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  }),
                )}
              </UnfoldedValuesProvider>
            </div>
            <TopicPeek containerRef={scrollRef} rows={treeItems} />
          </div>
        ) : (
          <EmptyState>
            {playerPresence === PlayerPresence.PRESENT && undebouncedFilterText
              ? `${t("noTopicsOrDatatypesMatching")} \n “${undebouncedFilterText}”`
              : t("noTopicsAvailable")}
            {playerPresence === PlayerPresence.RECONNECTING && t("waitingForConnection")}
          </EmptyState>
        )}
        {soleSelectedTopic != undefined && (
          <SelectedTopicKeys topicName={soleSelectedTopic} containerRef={scrollRef} />
        )}
        <DirectTopicStatsUpdater interval={6} />
      </div>
      {filesMenu && filesMenuFiles && (
        <TopicFilesPopover
          topic={filesMenu.topic}
          files={filesMenuFiles}
          anchorPosition={filesMenu.position}
          onClose={() => {
            setFilesMenu(undefined);
          }}
        />
      )}
      {contextMenuState && (
        <Suspense fallback={undefined}>
          <ContextMenu
            // A new right-click opens a fresh menu, not the old one with new props
            key={`${contextMenuState.position.left},${contextMenuState.position.top}`}
            onClose={handleContextMenuClose}
            anchorPosition={contextMenuState.position}
            messagePaths={contextMenuState.items}
            doubleClickOpens
          />
        </Suspense>
      )}
    </MessagePathSelectionProvider>
  );
}

const noPaths: ReadonlySet<string> = new Set();

/** From this width on, a topic's name, schema and numbers fit side by side. */
const ONE_LINE_MIN_WIDTH = 520;

function rowHeight(
  row: TopicListRow | undefined,
  density: "touch" | "twoLines" | "oneLine",
): number {
  if (row?.type === "schema" && row.keys && density === "touch") {
    return 44;
  }
  if (row?.type !== "topic" || density === "oneLine") {
    return density === "touch" ? 28 : 24;
  }
  // The original name of an aliased topic is a third line
  if (row.item.item.aliasedFromName != undefined) {
    return 52;
  }
  return density === "touch" ? 44 : 36;
}

function indentPx(depth: number): number {
  return 8 + depth * 16;
}

function NamespaceRow({
  row,
  style,
  onToggle,
}: {
  row: Extract<TopicListRow, { type: "namespace" }>;
  style: React.CSSProperties;
  onToggle: () => void;
}): React.JSX.Element {
  const Chevron = row.expanded ? ExpandMoreIcon : ChevronRightIcon;
  return (
    <div
      className={rowClasses.row}
      style={{ ...style, paddingLeft: indentPx(row.depth) - 4, cursor: "pointer" }}
      role="button"
      tabIndex={0}
      aria-expanded={row.expanded}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onToggle();
        }
      }}
    >
      <Chevron style={{ fontSize: fontSize.title }} color="action" />
      <FolderIcon style={{ fontSize: iconSize.base }} color="action" />
      <Typography variant="body2" noWrap className={classes.namespaceLabel}>
        {row.label}
      </Typography>
      <Typography variant="caption" color="textSecondary">
        {row.topicCount}
      </Typography>
    </div>
  );
}
