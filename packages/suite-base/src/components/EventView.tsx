// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import React, { Fragment } from "react";

import {
  HighlightChars,
  substringPositions,
} from "@digitalis/suite-base/components/HighlightChars";
import {
  TimelinePositionedEvent,
  DataSourceEvent,
} from "@digitalis/suite-base/context/EventsContext";

import classes from "./EventView.module.css";

function formatEventDuration(event: DataSourceEvent) {
  if (event.durationNanos === "0") {
    // instant
    return "-";
  }

  if (!event.durationNanos) {
    return "";
  }

  const intDuration = BigInt(event.durationNanos);

  if (intDuration >= BigInt(1e9)) {
    return `${Number(intDuration / BigInt(1e9))}s`;
  }

  if (intDuration >= BigInt(1e6)) {
    return `${Number(intDuration / BigInt(1e6))}ms`;
  }

  if (intDuration >= BigInt(1e3)) {
    return `${Number(intDuration / BigInt(1e3))}µs`;
  }

  return `${event.durationNanos}ns`;
}

function EventViewComponent(params: {
  event: TimelinePositionedEvent;
  filter: string;
  formattedTime: string;
  isHovered: boolean;
  isSelected: boolean;
  onClick: (event: TimelinePositionedEvent) => void;
  onHoverStart: (event: TimelinePositionedEvent) => void;
  onHoverEnd: (event: TimelinePositionedEvent) => void;
}): React.JSX.Element {
  const { event, filter, formattedTime, isHovered, isSelected, onClick, onHoverStart, onHoverEnd } =
    params;

  const fields = [
    ["start", formattedTime],
    Number(event.event.durationNanos) > 0 && ["duration", formatEventDuration(event.event)],
    ...Object.entries(event.event.metadata),
  ].filter((field) => field !== false);

  return (
    <div
      data-testid="sidebar-event"
      className={cx(
        classes.event,
        isSelected && classes.eventSelected,
        isHovered && classes.eventHovered,
      )}
      onClick={() => {
        onClick(event);
      }}
      onMouseEnter={() => {
        onHoverStart(event);
      }}
      onMouseLeave={() => {
        onHoverEnd(event);
      }}
    >
      {fields.map(([key, value]) => (
        <Fragment key={key}>
          <div className={classes.eventMetadata}>
            <HighlightChars str={key ?? ""} indices={substringPositions(key ?? "", filter)} />
          </div>
          <div className={classes.eventMetadata}>
            <HighlightChars str={value ?? ""} indices={substringPositions(value ?? "", filter)} />
          </div>
        </Fragment>
      ))}
      <div className={classes.spacer} />
    </div>
  );
}

export const EventView = React.memo(EventViewComponent);
