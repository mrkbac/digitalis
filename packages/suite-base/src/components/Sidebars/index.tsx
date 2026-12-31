// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";

import ErrorBoundary from "@digitalis/suite-base/components/ErrorBoundary";
import classes from "@digitalis/suite-base/components/Sidebars/index.module.css";
import { SidebarProps } from "@digitalis/suite-base/components/Sidebars/types";
import {
  availableKey,
  clampLeftSidebarPercentage,
} from "@digitalis/suite-base/components/Sidebars/utils";
import Stack from "@digitalis/suite-base/components/Stack";
import { useBackCloses, useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { duration } from "@digitalis/theme";

import { NewSidebar } from "./NewSidebar";

/** How long a closed sidebar stays to move out, in ms. */
const LEAVE_MS = duration.base;
const DEFAULT_SIDEBAR_WIDTH_PX = 320;
/** Neither sidebar may push the panel area below this share of the window. */
const MIN_CHILDREN_PERCENTAGE = 10;

/**
 * Drag handle on a sidebar edge. Reports the pointer position as a percentage of the container.
 */
function ResizeHandle({
  onResize,
  onResizeEnd,
}: {
  onResize: (percentage: number) => void;
  onResizeEnd: () => void;
}): React.JSX.Element {
  return (
    <div
      className={classes.resizeHandle}
      role="separator"
      aria-orientation="vertical"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const container = event.currentTarget.parentElement;
        if (!event.currentTarget.hasPointerCapture(event.pointerId) || container == undefined) {
          return;
        }
        const rect = container.getBoundingClientRect();
        onResize(((event.clientX - rect.left) / rect.width) * 100);
      }}
      // Fires after pointerup and when the browser cancels the drag, so the drag state always ends.
      onLostPointerCapture={onResizeEnd}
    />
  );
}

/** A share of the window's width, on whole pixels so the edges beside it stay sharp. */
function wholePixels(percentage: number): string {
  return `round(${percentage}%, 1px)`;
}

/**
 * The sidebar to draw: the selected one, or the one just closed while it moves out. A closed one
 * is on its way: it takes no input and no room.
 */
function useShownSidebar<K extends string>(
  selectedKey: K | undefined,
): { key: K | undefined; isLeaving: boolean } {
  const [last, setLast] = useState(selectedKey);
  if (selectedKey != undefined && selectedKey !== last) {
    setLast(selectedKey);
  }
  const isLeaving = selectedKey == undefined && last != undefined;
  useEffect(() => {
    if (!isLeaving) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setLast(undefined);
    }, LEAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isLeaving]);
  return { key: selectedKey ?? last, isLeaving };
}

export default function Sidebars<LeftKey extends string, RightKey extends string>(
  props: SidebarProps<LeftKey, RightKey>,
): React.JSX.Element {
  const {
    children,
    leftItems,
    selectedLeftKey: requestedLeftKey,
    onSelectLeftKey,
    leftSidebarSize,
    setLeftSidebarSize,
    rightItems,
    selectedRightKey: requestedRightKey,
    onSelectRightKey,
    rightSidebarSize,
    setRightSidebarSize,
    hasGutter = false,
  } = props;
  // A narrow window shows a sidebar as a page over the panels, which keep running under it.
  const narrow = useNarrowWindow();

  // A selected tab can disappear (e.g. Attachments when the next recording has none). The
  // sidebar then shows its first tab instead of closing in a state the toggle can't reopen.
  const selectedLeftKey = availableKey(requestedLeftKey, leftItems);
  const selectedRightKey = availableKey(requestedRightKey, rightItems);
  const leftSidebarOpen = selectedLeftKey != undefined;
  const rightSidebarOpen = selectedRightKey != undefined;
  const left = useShownSidebar(selectedLeftKey);
  const right = useShownSidebar(selectedRightKey);
  // Those that are open when the app starts are part of its first picture and don't slide in
  const [openSinceStart, setOpenSinceStart] = useState({
    left: leftSidebarOpen,
    right: rightSidebarOpen,
  });
  if ((openSinceStart.left && !leftSidebarOpen) || (openSinceStart.right && !rightSidebarOpen)) {
    setOpenSinceStart({
      left: openSinceStart.left && leftSidebarOpen,
      right: openSinceStart.right && rightSidebarOpen,
    });
  }
  const sidebarClass = (anchor: "left" | "right", { isLeaving }: { isLeaving: boolean }) =>
    cx(
      classes.sidebar,
      classes[anchor],
      narrow && classes.narrowSidebar,
      openSinceStart[anchor] && classes.openSinceStart,
      isLeaving && !narrow && classes.leaving,
      isLeaving && !narrow && hasGutter && anchor === "left" && classes.leavingLeft,
      isLeaving && !narrow && hasGutter && anchor === "right" && classes.leavingRight,
      isLeaving && narrow && classes.narrowLeaving,
    );
  useBackCloses({
    open: leftSidebarOpen,
    onClose: () => {
      onSelectLeftKey(undefined);
    },
  });
  useBackCloses({
    open: rightSidebarOpen,
    onClose: () => {
      onSelectRightKey(undefined);
    },
  });

  // Sizes while dragging a handle; saved when the drag ends.
  const [dragLeft, setDragLeft] = useState<number | undefined>();
  const [dragRight, setDragRight] = useState<number | undefined>();
  const latest = useRef({ dragLeft, dragRight });
  latest.current = { dragLeft, dragRight };

  const defaultWidth = (100 * DEFAULT_SIDEBAR_WIDTH_PX) / window.innerWidth;
  // The left size is the left sidebar's width; the right size is where the right sidebar starts.
  const leftWidth = clampLeftSidebarPercentage(dragLeft ?? leftSidebarSize ?? defaultWidth);
  const rightWidth = 100 - (dragRight ?? rightSidebarSize ?? 100 - defaultWidth);

  const resizeLeft = useCallback(
    (percentage: number) => {
      const maxWidth = 100 - MIN_CHILDREN_PERCENTAGE - (rightSidebarOpen ? rightWidth : 0);
      setDragLeft(Math.min(clampLeftSidebarPercentage(percentage), maxWidth));
    },
    [rightSidebarOpen, rightWidth],
  );
  const resizeRight = useCallback(
    (percentage: number) => {
      const minStart = MIN_CHILDREN_PERCENTAGE + (leftSidebarOpen ? leftWidth : 0);
      setDragRight(Math.min(Math.max(percentage, minStart), 100 - MIN_CHILDREN_PERCENTAGE));
    },
    [leftSidebarOpen, leftWidth],
  );

  // The children keep their place in the tree so they don't remount when a sidebar opens or closes.
  return (
    <Stack
      direction="row"
      className={hasGutter && !narrow ? classes.workspace : undefined}
      fullHeight
      overflow="hidden"
      position="relative"
      data-testid="sidebars-wrapper"
    >
      {left.key != undefined && [
        <div
          key="leftbar"
          className={sidebarClass("left", left)}
          inert={left.isLeaving}
          style={narrow ? undefined : { width: wholePixels(leftWidth) }}
        >
          <ErrorBoundary>
            <NewSidebar<LeftKey>
              anchor="left"
              onClose={() => {
                onSelectLeftKey(undefined);
              }}
              items={leftItems}
              activeTab={left.key}
              setActiveTab={onSelectLeftKey}
            />
          </ErrorBoundary>
        </div>,
        !narrow && leftSidebarOpen && (
          <ResizeHandle
            key="lefthandle"
            onResize={resizeLeft}
            onResizeEnd={() => {
              // A click without movement keeps the saved size
              if (latest.current.dragLeft != undefined) {
                setLeftSidebarSize(latest.current.dragLeft);
              }
              setDragLeft(undefined);
            }}
          />
        ),
      ]}
      <div
        key="children"
        role="main"
        className={cx(
          classes.children,
          narrow && (left.key != undefined || right.key != undefined) && classes.coveredChildren,
        )}
      >
        <ErrorBoundary>{children as React.JSX.Element}</ErrorBoundary>
      </div>
      {right.key != undefined && [
        !narrow && rightSidebarOpen && (
          <ResizeHandle
            key="righthandle"
            onResize={resizeRight}
            onResizeEnd={() => {
              if (latest.current.dragRight != undefined) {
                setRightSidebarSize(latest.current.dragRight);
              }
              setDragRight(undefined);
            }}
          />
        ),
        <div
          key="rightbar"
          className={sidebarClass("right", right)}
          inert={right.isLeaving}
          style={narrow ? undefined : { width: wholePixels(rightWidth) }}
        >
          <ErrorBoundary>
            <NewSidebar<RightKey>
              anchor="right"
              onClose={() => {
                onSelectRightKey(undefined);
              }}
              items={rightItems}
              activeTab={right.key}
              setActiveTab={onSelectRightKey}
            />
          </ErrorBoundary>
        </div>,
      ]}
    </Stack>
  );
}
