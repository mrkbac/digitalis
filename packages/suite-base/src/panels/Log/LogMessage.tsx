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

import { alpha } from "@mui/material";
import React from "react";
import { makeStyles } from "tss-react/mui";

import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import useLogStyles from "@digitalis/suite-base/panels/Log/useLogStyles";
import { TimeDisplayMethod } from "@digitalis/suite-base/types/panels";
import { customTypography } from "@digitalis/theme";

import LevelToString from "./LevelToString";
import Stamp from "./Stamp";
import { LOG_BUTTONS } from "./buttons";
import { NormalizedLogMessage } from "./types";

const COPY_WIDTH = 20;
/** Fits the longest count, such as "1.2K" or "123K", so a growing count moves nothing. */
const REPEATS_WIDTH = 32;

const countFormat = new Intl.NumberFormat("en", { notation: "compact" });

const useStyles = makeStyles()((theme) => ({
  root: {
    position: "relative",
    // Subsequent lines are indented bu using left padding, so we undo the padding for the first line
    // with textIndent
    textIndent: -20,
    paddingLeft: 20,
    paddingRight: COPY_WIDTH,
    whiteSpace: "pre-wrap",
    paddingTop: 1,
    paddingBottom: 1,
    lineHeight: 1,
    fontFamily: customTypography.fontMonospace,
    wordBreak: "break-word",
    borderLeft: "2px solid transparent",

    "&:hover": {
      backgroundColor: theme.palette.action.hover,
    },
    "&:hover .copy-button": {
      visibility: "visible",
    },
  },
  withRepeats: {
    paddingRight: COPY_WIDTH + REPEATS_WIDTH,
  },
  seekable: {
    cursor: "pointer",
  },
  current: {
    backgroundColor: theme.palette.action.selected,
    borderLeftColor: theme.palette.primary.main,
  },
  future: {
    opacity: 0.5,
  },
  // Matches the hover bar color of Plot and the timelines; shown at full strength even after the
  // playhead (declared after `future` so it wins)
  hovered: {
    backgroundColor: alpha(theme.palette.warning.main, 0.2),
    borderLeftColor: theme.palette.warning.main,
    opacity: 1,
  },
  // As tall as the row, so that it is easier to hit on a touch screen
  repeatsButton: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: COPY_WIDTH,
    width: REPEATS_WIDTH,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "flex-end",
    textIndent: 0,
    padding: "1px 0",
    border: "none",
    background: "none",
    color: theme.palette.text.secondary,
    cursor: "pointer",

    "&:hover": {
      color: theme.palette.text.primary,
    },
  },
  repeatsCount: {
    minWidth: 16,
    padding: "0 3px",
    borderRadius: 6,
    backgroundColor: theme.palette.action.focus,
    font: `10px/12px ${customTypography.fontMonospace}`,
    textAlign: "center",
  },
  copyButton: {
    visibility: "hidden",
    "@media (hover: none)": { visibility: "visible" },
    position: "absolute",
    top: 0,
    right: 2,
    textIndent: 0,
    padding: 0,
    border: "none",
    background: "none",
    color: theme.palette.text.secondary,
    cursor: "pointer",
    lineHeight: 0,

    "&:hover": {
      color: theme.palette.text.primary,
    },
  },
}));

export default React.memo(function LogMessage(props: {
  value: NormalizedLogMessage;
  timestampFormat: TimeDisplayMethod;
  timeZone: string | undefined;
  /** Row nearest the playhead */
  current?: boolean;
  /** Row after the playhead */
  future?: boolean;
  /** Row nearest the time hovered in another panel or timeline */
  hovered?: boolean;
  /** Keep room for a repeat count, so that a row getting one doesn't wrap its text anew */
  reserveRepeats?: boolean;
  /** Number of identical messages in a row this one belongs to */
  repeatCount?: number;
  /** Whether each of them has its row */
  isExpanded?: boolean;
  /** Whether this is the first of them, which shows the count */
  isFirstRepeat?: boolean;
  /** Show or hide the single messages of a repeated one */
  onToggleRepeats?: (value: NormalizedLogMessage) => void;
  onHover?: (value: NormalizedLogMessage) => void;
  onClick?: (value: NormalizedLogMessage) => void;
  onCopy?: (value: NormalizedLogMessage) => void;
}) {
  const {
    value: msg,
    timestampFormat,
    timeZone,
    current,
    future,
    hovered,
    reserveRepeats,
    repeatCount = 1,
    isExpanded = false,
    isFirstRepeat = true,
    onToggleRepeats,
    onHover,
    onClick,
    onCopy,
  } = props;

  const { classes, cx } = useStyles();
  const { classes: logClasses } = useLogStyles();
  const copyTitle = usePanelButtonTitle(LOG_BUTTONS.copyMessage);

  const expandTitle = usePanelButtonTitle(LOG_BUTTONS.expandRepeats);
  const collapseTitle = usePanelButtonTitle(LOG_BUTTONS.collapseRepeats);
  const repeatsTitle = `${isExpanded ? collapseTitle : expandTitle} (${repeatCount.toLocaleString()})`;

  const strLevel = LevelToString(msg.level);
  const stamp = msg.stamp;

  // the first message line is rendered with the info/stamp/name
  // following newlines are rendered on their own line
  const lines = msg.message.split("\n");

  return (
    <div
      className={cx(classes.root, {
        [logClasses.fatal]: strLevel === "FATAL",
        [logClasses.error]: strLevel === "ERROR",
        [logClasses.warn]: strLevel === "WARN",
        [logClasses.info]: strLevel === "INFO",
        [logClasses.debug]: strLevel === "DEBUG",
        [classes.withRepeats]: reserveRepeats === true,
        [classes.seekable]: onClick != undefined,
        [classes.current]: current === true,
        [classes.future]: future === true,
        [classes.hovered]: hovered === true,
      })}
      onMouseEnter={
        onHover
          ? () => {
              onHover(msg);
            }
          : undefined
      }
      onClick={
        onClick
          ? () => {
              // Don't seek when the user is selecting text
              if (window.getSelection()?.isCollapsed !== false) {
                onClick(msg);
              }
            }
          : undefined
      }
    >
      <div>
        <span>[{strLevel.padStart(5, " ")}]</span>
        <span>
          [
          <Stamp stamp={stamp} timestampFormat={timestampFormat} timeZone={timeZone} />]
        </span>
        {msg.name != undefined && <span>[{msg.name}]:</span>}
        <span>&nbsp;</span>
        <span>{lines[0]}</span>
      </div>
      {/* extra lines */}
      <div>
        {/* using array index as key is desired here since the index does not change */}
        {lines.slice(1).map((line, idx) => {
          return (
            <div key={idx}>
              &nbsp;&nbsp;&nbsp;&nbsp;
              {line}
            </div>
          );
        })}
      </div>
      {repeatCount > 1 && (
        <button
          type="button"
          className={classes.repeatsButton}
          title={repeatsTitle}
          aria-label={repeatsTitle}
          aria-expanded={isExpanded}
          onClick={(event) => {
            event.stopPropagation();
            onToggleRepeats?.(msg);
          }}
        >
          {isFirstRepeat ? (
            <span className={classes.repeatsCount}>{countFormat.format(repeatCount)}</span>
          ) : (
            <LOG_BUTTONS.collapseRepeats.icon style={{ fontSize: 12 }} />
          )}
        </button>
      )}
      {onCopy && (
        <button
          type="button"
          className={cx(classes.copyButton, "copy-button")}
          title={copyTitle}
          aria-label={copyTitle}
          onClick={(event) => {
            event.stopPropagation();
            onCopy(msg);
          }}
        >
          <LOG_BUTTONS.copyMessage.icon style={{ fontSize: 16 }} />
        </button>
      )}
    </div>
  );
});
