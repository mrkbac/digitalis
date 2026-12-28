// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { ReactElement, Ref } from "react";

import {
  Button,
  ButtonProps,
  Chip,
  Paper,
  useClickAway,
  useForkRef,
} from "@digitalis/suite-base/ui";

import classes from "./PanelOverlay.module.css";

export type PanelOverlayProps = {
  actions?: {
    key: string;
    text: string;
    icon: ReactElement;
    onClick?: () => void;
    color?: ButtonProps["color"];
  }[];
  dropMessage?: string;
  highlightMode?: "active" | "all";
  open: boolean;
  variant?: "validDropTarget" | "invalidDropTarget" | "selected";
  onClickAway?: () => void;
  ref?: Ref<HTMLDivElement>;
};

export function PanelOverlay(props: PanelOverlayProps): React.JSX.Element | null {
  const { actions, variant, highlightMode, dropMessage, open, onClickAway, ref } = props;
  const clickAway = useClickAway<HTMLDivElement>(open ? onClickAway : undefined);
  const rootRef = useForkRef(ref, clickAway.ref);
  if (!open) {
    return null;
  }

  return (
    <div
      ref={rootRef}
      onClick={clickAway.onClick}
      className={cx(
        classes.backdrop,
        variant === "invalidDropTarget" && classes.invalidTarget,
        variant === "validDropTarget" && classes.validTarget,
        variant === "selected" && classes.selected,
        highlightMode === "active" && classes.highlightActive,
        highlightMode === "all" && classes.highlightAll,
      )}
    >
      {dropMessage && variant === "validDropTarget" ? (
        <Chip size="small" color="primary" label={dropMessage} className={classes.chip} />
      ) : (
        actions && (
          <div className={classes.buttonGroup}>
            {actions.map((action) => (
              <Paper key={action.key} elevation={0} className={classes.buttonPaper}>
                <Button
                  fullWidth
                  variant="outlined"
                  className={classes.button}
                  onClick={action.onClick}
                  startIcon={action.icon}
                  color={action.color}
                >
                  <div className={classes.buttonText}>{action.text}</div>
                </Button>
              </Paper>
            ))}
          </div>
        )
      )}
    </div>
  );
}
