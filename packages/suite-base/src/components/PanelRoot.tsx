// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { HTMLAttributes, PropsWithChildren, Ref } from "react";

import classes from "./PanelRoot.module.css";
import type { FullscreenState } from "./useFullscreenState";

export const PANEL_ROOT_CLASS_NAME = "LichtblickPanelRoot-root";

type PanelRootProps = {
  fullscreenState: FullscreenState;
  selected: boolean;
  sourceRect: DOMRectReadOnly | undefined;
  hasFullscreenDescendant: boolean;
} & HTMLAttributes<HTMLDivElement>;

export function PanelRoot(
  props: PropsWithChildren<PanelRootProps> & { ref?: Ref<HTMLDivElement> },
): React.JSX.Element {
  const {
    className,
    fullscreenState,
    hasFullscreenDescendant,
    selected,
    sourceRect,
    ref,
    style,
    ...rest
  } = props;
  // Fullscreen starts from the place in the layout, and ends there
  const isMoving = fullscreenState === "entering" || fullscreenState === "exiting";

  const classNames = cx(
    PANEL_ROOT_CLASS_NAME,
    className,
    classes.root,
    isMoving && classes.moving,
    fullscreenState === "entered" && classes.entered,
    fullscreenState === "exiting" && classes.exiting,
    fullscreenState === "exited" && classes.exited,
    hasFullscreenDescendant && classes.hasFullscreenDescendant,
    selected && classes.rootSelected,
  );

  return (
    <div
      ref={ref}
      className={classNames}
      data-selected={selected ? "" : undefined}
      style={
        isMoving && sourceRect
          ? {
              top: sourceRect.top,
              left: sourceRect.left,
              right: window.innerWidth - sourceRect.right,
              bottom: window.innerHeight - sourceRect.bottom,
              ...style,
            }
          : style
      }
      {...rest}
    >
      {props.children}
    </div>
  );
}
