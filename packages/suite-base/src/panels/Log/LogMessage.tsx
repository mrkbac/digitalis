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

import React from "react";
import { makeStyles } from "tss-react/mui";

import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { rowActionsOnHover } from "@digitalis/suite-base/components/rowActions";
import useLogStyles from "@digitalis/suite-base/panels/Log/useLogStyles";
import { TimeDisplayMethod } from "@digitalis/suite-base/types/panels";
import { customTypography, fontSize, iconSize, radius } from "@digitalis/theme";

import LevelToString from "./LevelToString";
import Stamp from "./Stamp";
import { LOG_BUTTONS } from "./buttons";
import { NormalizedLogMessage } from "./types";

const COPY_WIDTH = 20;
/** Fits the longest count, such as "1.2K" or "123K", so a growing count moves nothing. */
const REPEATS_WIDTH = 40;

const countFormat = new Intl.NumberFormat("en", { notation: "compact" });

const useStyles = makeStyles()((theme) => ({
  root: {
    position: "relative",
    // Subsequent lines are indented bu using left padding, so we undo the padding for the first line
    // with textIndent
    textIndent: -20,
    paddingLeft: theme.spacing(3),
    paddingRight: COPY_WIDTH,
    whiteSpace: "pre-wrap",
    paddingBlock: theme.spacing(0.25),
    lineHeight: "16px",
    color: theme.palette.text.primary,
    fontFamily: customTypography.fontMonospace,
    wordBreak: "break-word",
    borderLeft: "2px solid transparent",

    "&:hover": {
      backgroundColor: theme.palette.action.hover,
    },
    ...rowActionsOnHover(".copy-button"),
  },
  meta: {
    color: theme.palette.text.secondary,
  },
  withRepeats: {
    paddingRight: COPY_WIDTH + REPEATS_WIDTH,
  },
  seekable: {
    cursor: "pointer",
  },
  current: {
    backgroundColor: theme.palette.action.selected,
    borderLeftColor: theme.palette.time.now,
  },
  // Steps back by color rather than opacity, which would leave too little contrast to read
  future: {
    color: theme.palette.text.secondary,
  },
  // Matches the hover bar color of Plot and the timelines; shown at full strength even after the
  // playhead (declared after `future` so it wins)
  hovered: {
    backgroundColor: theme.palette.action.hover,
    borderLeftColor: theme.palette.time.hover,
    color: theme.palette.text.primary,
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
    padding: theme.spacing(0.25, 0),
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
    padding: theme.spacing(0, 0.5),
    borderRadius: radius.item,
    backgroundColor: theme.palette.action.focus,
    fontFamily: customTypography.fontMonospace,
    fontSize: fontSize.small,
    lineHeight: "16px",
    textAlign: "center",
  },
  copyButton: {
    position: "absolute",
    top: theme.spacing(0.25),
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
        <span
          className={cx({
            [logClasses.fatal]: strLevel === "FATAL",
            [logClasses.error]: strLevel === "ERROR",
            [logClasses.warn]: strLevel === "WARN",
            [logClasses.info]: strLevel === "INFO",
            [logClasses.debug]: strLevel === "DEBUG",
          })}
        >
          {strLevel.padEnd(5, " ")}
        </span>{" "}
        <span className={classes.meta}>
          <Stamp stamp={stamp} timestampFormat={timestampFormat} timeZone={timeZone} />
          {msg.name != undefined && ` ${msg.name}`}
        </span>{" "}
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
            <LOG_BUTTONS.collapseRepeats.icon style={{ fontSize: iconSize.base }} />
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
          <LOG_BUTTONS.copyMessage.icon style={{ fontSize: fontSize.title }} />
        </button>
      )}
    </div>
  );
});
