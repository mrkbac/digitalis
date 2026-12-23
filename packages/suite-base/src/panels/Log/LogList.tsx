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

import { compare } from "@foxglove/rostime";
import { Fab } from "@mui/material";
import { Range, elementScroll, useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { Time } from "@digitalis/suite";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { NormalizedLogMessage } from "@digitalis/suite-base/panels/Log/types";

import { useStyles } from "./LogList.style";
import LogMessage from "./LogMessage";
import { LOG_BUTTONS } from "./buttons";
import { indexOfItem, lastIndexAtOrBefore } from "./timeIndex";

export type LogListApi = {
  /** Scroll a row into view and stop following the playhead */
  scrollToIndex: (index: number) => void;
  /** Resume following the playhead */
  follow: () => void;
};

export type LogListProps = {
  items: readonly NormalizedLogMessage[];
  /** Current playback time; rows after it are dimmed. Undefined follows the newest row. */
  currentTime?: Time;
  /**
   * Row a problem jump landed on. It is marked current instead of the last row at the playhead
   * while it shares the playhead's time (or, without a current time, until following resumes).
   */
  selected?: NormalizedLogMessage;
  /**
   * Called when `selected` stops applying: the user resumes following (the follow button, or
   * scrolling back to the end), or the playhead leaves the selected row's time after reaching it.
   */
  onDeselect?: () => void;
  /** Called when a row is clicked; rows are not clickable without it */
  onSeek?: (time: Time) => void;
  onCopy?: (item: NormalizedLogMessage) => void;
  /** Row to mark as nearest the shared hover time; never scrolled to */
  hoveredIndex?: number;
  /** Called with the row under the pointer, undefined when the pointer leaves the list */
  onHover?: (item: NormalizedLogMessage | undefined) => void;
  apiRef?: React.Ref<LogListApi>;
};

/** Rows enter and leave the list in blocks of this many. */
const ROW_BLOCK = 8;

/**
 * The rows to render: the visible ones and the overscan, widened to whole blocks. Following the
 * playhead of a recording scrolls by one row per message; with blocks, rows are added and measured
 * once per block instead of once per message. A live list ends at its newest row, so the end is
 * limited by the count and each message still adds one row there; only the start moves in blocks.
 */
export function rowsToRender(range: Range): number[] {
  const start = Math.max(
    Math.floor((range.startIndex - range.overscan) / ROW_BLOCK) * ROW_BLOCK,
    0,
  );
  const end = Math.min(
    Math.ceil((range.endIndex + range.overscan + 1) / ROW_BLOCK) * ROW_BLOCK,
    range.count,
  );
  return Array.from({ length: Math.max(end - start, 0) }, (_, i) => start + i);
}

/**
 * Virtualized list of log messages that follows the playhead: the row nearest the current time
 * is highlighted and kept in view. For live data this means following the newest row.
 * Scrolling away stops following until the user scrolls back or presses the follow button.
 */
function LogList({
  items,
  currentTime,
  selected,
  onDeselect,
  onSeek,
  onCopy,
  hoveredIndex,
  onHover,
  apiRef,
}: LogListProps): React.JSX.Element {
  const { classes } = useStyles();
  const followTitle = usePanelButtonTitle(LOG_BUTTONS.followPlayhead);
  const { timeFormat, timeZone } = useAppTimeFormat();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Stable keys per message, so measured row heights survive filtering
  const keyOf = useMemo(() => {
    const keys = new WeakMap<NormalizedLogMessage, number>();
    let nextKey = 0;
    return (item: NormalizedLogMessage) => {
      let key = keys.get(item);
      if (key == undefined) {
        key = nextKey++;
        keys.set(item, key);
      }
      return key;
    };
  }, []);

  // A new function makes the virtualizer re-measure every row, so only change it with the items:
  // the playhead re-renders this list every frame.
  const getItemKey = useCallback((index: number) => keyOf(items[index]!), [items, keyOf]);

  // scrollTop set by our own scrolling, so the resulting scroll event isn't taken as user input
  const programmaticScrollTop = useRef<number | undefined>(undefined);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 14,
    overscan: 3,
    rangeExtractor: rowsToRender,
    getItemKey,
    measureElement: (element) => element.getBoundingClientRect().height,
    // Avoids "ResizeObserver loop" errors while the list scrolls
    useAnimationFrameWithResizeObserver: true,
    scrollToFn: (offset, options, instance) => {
      const before = scrollRef.current?.scrollTop;
      elementScroll(offset, options, instance);
      const after = scrollRef.current?.scrollTop;
      // Only a real move dispatches a scroll event that clears the marker; recording a no-op would
      // leave a stale marker, and clearing it would drop a still-pending earlier event.
      if (after !== before) {
        programmaticScrollTop.current = after;
      }
    },
  });

  const playheadIndex = useMemo(
    () => (currentTime == undefined ? items.length - 1 : lastIndexAtOrBefore(items, currentTime)),
    [items, currentTime],
  );

  const [following, setFollowing] = useState(true);

  const selectedIndex = useMemo(
    () => (selected ? indexOfItem(items, selected) : -1),
    [items, selected],
  );
  const showSelected =
    selected != undefined &&
    selectedIndex !== -1 &&
    (currentTime == undefined ? !following : compare(selected.receiveTime, currentTime) === 0);
  const currentIndex = showSelected ? selectedIndex : playheadIndex;

  // The selected row's own seek may still be pending, so only leaving its time after reaching it
  // ends the selection; coming back to that time later must not revive it.
  const reachedSelected = useRef(false);
  useEffect(() => {
    // Every new selection, the same row again included, starts with its seek pending
    reachedSelected.current = false;
  }, [selected]);
  useEffect(() => {
    if (selected == undefined || currentTime == undefined) {
      return;
    }
    if (compare(selected.receiveTime, currentTime) === 0) {
      reachedSelected.current = true;
    } else if (reachedSelected.current) {
      onDeselect?.();
    }
  }, [currentTime, selected, onDeselect]);

  const scrollToRow = useCallback(
    (index: number) => {
      const item = virtualizer.measurementsCache[index];
      if (!item) {
        return;
      }
      // Like react-window's "smart" alignment: scroll minimally when the row is within one
      // viewport of being visible, otherwise center it.
      const offset = virtualizer.scrollOffset ?? 0;
      const size = virtualizer.scrollRect?.height ?? 0;
      const near = offset >= item.end - 2 * size && offset <= item.start + size;
      virtualizer.scrollToIndex(index, { align: near ? "auto" : "center" });
    },
    [virtualizer],
  );

  useEffect(() => {
    if (following && items.length > 0) {
      scrollToRow(Math.max(currentIndex, 0));
    }
  }, [following, currentIndex, items, scrollToRow]);

  const follow = useCallback(() => {
    setFollowing(true);
  }, []);

  useImperativeHandle(
    apiRef,
    () => ({
      scrollToIndex: (index) => {
        setFollowing(false);
        scrollToRow(index);
      },
      follow,
    }),
    [follow, scrollToRow],
  );

  const playheadIsLast = playheadIndex === items.length - 1;
  const onScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop, offsetHeight, scrollHeight } = event.currentTarget;
      if (
        programmaticScrollTop.current != undefined &&
        Math.abs(scrollTop - programmaticScrollTop.current) < 1
      ) {
        programmaticScrollTop.current = undefined;
        return;
      }
      // Like a terminal: scrolling back to the end resumes following when the playhead is there
      const isAtEnd = scrollTop + offsetHeight >= scrollHeight - 1;
      const resume = isAtEnd && playheadIsLast;
      setFollowing(resume);
      if (resume) {
        onDeselect?.();
      }
    },
    [onDeselect, playheadIsLast],
  );

  const onRowClick = useMemo(
    () =>
      onSeek
        ? (item: NormalizedLogMessage) => {
            setFollowing(true);
            onSeek(item.receiveTime);
          }
        : undefined,
    [onSeek],
  );

  const dimFuture = currentTime != undefined;

  return (
    <div
      style={{ position: "relative", width: "100%", height: "100%" }}
      data-testid="virtualized-list"
      onMouseLeave={() => {
        onHover?.(undefined);
      }}
    >
      <div
        ref={scrollRef}
        role="list"
        style={{ outline: "none", width: "100%", height: "100%", overflowY: "auto" }}
        onScroll={onScroll}
        data-testid="scrollable-list"
      >
        <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const index = virtualRow.index;
            return (
              <div
                key={virtualRow.key}
                data-index={index}
                ref={virtualizer.measureElement}
                role="listitem"
                aria-posinset={index + 1}
                aria-setsize={items.length}
                style={{
                  position: "absolute",
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                <LogMessage
                  value={items[index]!}
                  timestampFormat={timeFormat}
                  timeZone={timeZone}
                  current={index === currentIndex}
                  future={dimFuture && index > currentIndex}
                  hovered={index === hoveredIndex}
                  onHover={onHover}
                  onClick={onRowClick}
                  onCopy={onCopy}
                />
              </div>
            );
          })}
        </div>
      </div>
      {!following && (
        <Fab
          size="small"
          title={followTitle}
          onClick={() => {
            follow();
            onDeselect?.();
          }}
          className={classes.floatingButton}
          data-testid="scroll-to-bottom-button"
        >
          <LOG_BUTTONS.followPlayhead.icon />
        </Fab>
      )}
    </div>
  );
}

export default LogList;
