// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Divider, MenuItem } from "@mui/material";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { Immutable } from "@digitalis/suite";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";

/**
 * Types of items that can be included in a context menu. Either a clickable item
 * or a divider.
 */
export type PanelContextMenuItem =
  | {
      /** Type of selectable menu items. */
      type: "item";

      /** True if the item should be shown but disabled. */
      disabled?: boolean;

      /** Label shown for the menu item. */
      label: string;

      /** Callback triggered by clicking the item. */
      onclick: () => void;
    }
  | {
      /** Type of item dividers. */
      type: "divider";
    };

type PanelContextMenuProps = {
  /** @returns List of menu items */
  getItems: () => Immutable<PanelContextMenuItem[]>;
};

/**
 * What fired a contextmenu event: browsers that send it as a PointerEvent say so; else the last
 * pointer pressed in the panel. A keyboard's context menu key reports an empty type.
 */
function contextMenuPointerType(event: MouseEvent, lastPointerType: string): string {
  return "pointerType" in event && typeof event.pointerType === "string" && event.pointerType !== ""
    ? event.pointerType
    : lastPointerType;
}

/**
 * This is a convenience component for attaching a context menu to a panel. It
 * must be a child of a Panel component to work.
 */
function PanelContextMenuComponent(props: PanelContextMenuProps): React.JSX.Element {
  const { getItems } = props;

  const rootRef = useRef<HTMLDivElement>(null);

  const [position, setPosition] = useState<undefined | { x: number; y: number }>();

  const handleClose = useCallback(() => {
    setPosition(undefined);
  }, []);

  const [items, setItems] = useState<Immutable<PanelContextMenuItem[]>>([]);

  useEffect(() => {
    const parent = rootRef.current?.closest<HTMLElement>(`.${PANEL_ROOT_CLASS_NAME}`);
    if (!parent) {
      return;
    }

    const open = (event: MouseEvent) => {
      setPosition({ x: event.clientX, y: event.clientY });
      setItems(getItems());
    };

    // A mouse opens the menu when the right button is released, but not if the mouse moved in
    // between press & release: right-dragging pans or rotates the view in some panels. The
    // browser's contextmenu event can't tell, as macOS fires it on press.
    let rightClickState: "none" | "down" | "canceled" = "none";
    const handleMouseUp = (event: MouseEvent) => {
      if (event.button === 2 && rightClickState === "down") {
        open(event);
        rightClickState = "none";
      }
    };
    const handleMouseMove = (_event: MouseEvent) => {
      rightClickState = "canceled";
    };
    const handleMouseDown = (event: MouseEvent) => {
      if (event.button === 2) {
        rightClickState = "down";
      }
    };
    // Touch has no right button: a long press fires only contextmenu (Android; iOS fires none).
    let lastPointerType = "mouse";
    const handlePointerDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType;
    };
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      if (contextMenuPointerType(event, lastPointerType) !== "mouse") {
        open(event);
      }
    };

    parent.addEventListener("pointerdown", handlePointerDown, { capture: true });
    parent.addEventListener("mousedown", handleMouseDown);
    parent.addEventListener("mousemove", handleMouseMove);
    parent.addEventListener("mouseup", handleMouseUp);
    parent.addEventListener("contextmenu", handleContextMenu);
    return () => {
      parent.removeEventListener("pointerdown", handlePointerDown, { capture: true });
      parent.removeEventListener("mousedown", handleMouseDown);
      parent.removeEventListener("mousemove", handleMouseMove);
      parent.removeEventListener("mouseup", handleMouseUp);
      parent.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [getItems]);

  return (
    <div
      ref={rootRef}
      onContextMenu={(event) => {
        event.preventDefault();
      }}
    >
      <Menu
        open={position != undefined}
        onClose={handleClose}
        anchorReference="anchorPosition"
        anchorPosition={position ? { top: position.y, left: position.x } : undefined}
        slotProps={{
          list: {
            dense: true,
          },
        }}
      >
        {items.map((item, index) => {
          if (item.type === "divider") {
            return <Divider variant="middle" key={`divider_${index}`} />;
          }

          return (
            <MenuItem
              onClick={() => {
                handleClose();
                item.onclick();
              }}
              key={`item_${index}_${item.label}`}
              disabled={item.disabled}
            >
              {item.label}
            </MenuItem>
          );
        })}
      </Menu>
    </div>
  );
}

export const PanelContextMenu = React.memo(PanelContextMenuComponent);
