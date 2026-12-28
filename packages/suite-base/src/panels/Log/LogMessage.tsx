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

import cx from "clsx";
import React from "react";

import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import logClasses from "@digitalis/suite-base/panels/Log/logLevels.module.css";
import { TimeDisplayMethod } from "@digitalis/suite-base/types/panels";
import { fontSize, iconSize } from "@digitalis/theme";

import LevelToString from "./LevelToString";
import classes from "./LogMessage.module.css";
import Stamp from "./Stamp";
import { LOG_BUTTONS } from "./buttons";
import { NormalizedLogMessage } from "./types";

const countFormat = new Intl.NumberFormat("en", { notation: "compact" });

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
      className={cx(
        classes.root,
        reserveRepeats === true && classes.withRepeats,
        onClick != undefined && classes.seekable,
        current === true && classes.current,
        future === true && classes.future,
        hovered === true && classes.hovered,
      )}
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
          className={cx(
            strLevel === "FATAL" && logClasses.fatal,
            strLevel === "ERROR" && logClasses.error,
            strLevel === "WARN" && logClasses.warn,
            strLevel === "INFO" && logClasses.info,
            strLevel === "DEBUG" && logClasses.debug,
          )}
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
