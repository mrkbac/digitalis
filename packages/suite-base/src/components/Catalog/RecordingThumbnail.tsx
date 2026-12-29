// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { subtract } from "@foxglove/rostime";
import cx from "clsx";

import { formatByteSize } from "@digitalis/den/format";
import { Tooltip } from "@digitalis/suite-base/ui";
import { format, formatDurationCompact, formatShort } from "@digitalis/suite-base/util/formatTime";
import { ImageOffIcon } from "@digitalis/theme/src/icons";

import { AnimatedThumbnail } from "./AnimatedThumbnail";
import classes from "./RecordingThumbnail.module.css";
import { wallStart } from "./search";
import { CatalogRecording } from "./types";

/** The start as a date, or "–" when it is unknown or not a wall-clock time (e.g. sim time). */
export function formatStart(r: CatalogRecording, timezone?: string): string {
  const start = wallStart(r);
  return start ? format(start, timezone) : "–";
}

/** "duration · size", leaving out what isn't known. */
export function lengthCaption(r: CatalogRecording): string {
  return [
    r.start && r.end ? formatDurationCompact(subtract(r.end, r.start)) : undefined,
    r.size != undefined ? formatByteSize(r.size) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "start · duration · size", leaving out what isn't known. */
export function recordingCaption(r: CatalogRecording, timezone?: string): string {
  const start = wallStart(r);
  return [start && formatShort(start, timezone), lengthCaption(r)].filter(Boolean).join(" · ");
}

/**
 * A small thumbnail that plays the recording's clip, with a large playing preview on hover. For
 * rows listing recordings: the catalog's list and anything showing a recording it knows.
 */
export function RecordingThumbnail({
  recording,
}: {
  recording: CatalogRecording;
}): React.JSX.Element {
  if (recording.thumbnail == undefined) {
    return (
      <span className={cx(classes.thumbnail, classes.empty)}>
        <ImageOffIcon fontSize="small" />
      </span>
    );
  }
  return (
    <Tooltip
      placement="right"
      classes={{ tooltip: classes.previewTooltip }}
      title={<AnimatedThumbnail recording={recording} className={classes.preview} />}
    >
      <div>
        <AnimatedThumbnail recording={recording} className={classes.thumbnail} />
      </div>
    </Tooltip>
  );
}
