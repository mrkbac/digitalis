// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Divider, MenuItem, Typography } from "@mui/material";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { makeStyles } from "tss-react/mui";

import { Immutable } from "@digitalis/suite";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";
import {
  type ContextPress,
  listenForContextPress,
} from "@digitalis/suite-base/util/listenForContextPress";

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

      /** What the item acts on, shown below the label, e.g. the text it copies. */
      detail?: string;

      /** Callback triggered by clicking the item. */
      onclick: () => void;
    }
  | {
      /** Type of item dividers. */
      type: "divider";
    };

const useStyles = makeStyles()({
  item: {
    flexDirection: "column",
    alignItems: "flex-start",
  },
});

type PanelContextMenuProps = {
  /**
   * @param press Where the menu was asked for, for actions on that spot
   * @returns List of menu items; no menu opens when it is empty
   */
  getItems: (press: ContextPress) => Immutable<PanelContextMenuItem[]>;
};

/**
 * This is a convenience component for attaching a context menu to a panel, opened
 * by a right-click or a long press. It must be a child of a Panel component to work.
 */
function PanelContextMenuComponent(props: PanelContextMenuProps): React.JSX.Element {
  const { getItems } = props;
  const { classes } = useStyles();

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

    return listenForContextPress(parent, (press) => {
      const pressItems = getItems(press);
      if (pressItems.length === 0) {
        return false;
      }
      setPosition({ x: press.clientX, y: press.clientY });
      setItems(pressItems);
      return true;
    });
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
        // A panel in its own window: without an anchor element, MUI would use the main window
        container={rootRef.current?.ownerDocument.body}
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
              className={classes.item}
            >
              {item.label}
              {item.detail != undefined && (
                <Typography component="span" variant="caption" color="textSecondary">
                  {item.detail}
                </Typography>
              )}
            </MenuItem>
          );
        })}
      </Menu>
    </div>
  );
}

export const PanelContextMenu = React.memo(PanelContextMenuComponent);
