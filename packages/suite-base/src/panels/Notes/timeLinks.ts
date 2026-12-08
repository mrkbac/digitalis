// SPDX-License-Identifier: MPL-2.0

import {
  add,
  clampTime,
  fromString,
  isTimeInRangeInclusive,
  subtract,
  Time,
  toString,
} from "@foxglove/rostime";

/**
 * A link to a playback moment, stored as a plain Markdown link `[label](#t=<time>&o=<offset>)`:
 * the absolute time pins the moment in this recording, the offset from its start keeps the link
 * useful in another run of the same scenario.
 */
export function timeLinkHref(time: Time, start: Time): string {
  return `#t=${toString(time)}&o=${toString(subtract(time, start))}`;
}

export function parseTimeLinkHref(
  href: string | null | undefined,
): { time: Time; offset: Time } | undefined {
  const match = /^#t=(\d+\.\d+)&o=(\d+\.\d+)$/.exec(href ?? "");
  const time = match ? fromString(match[1]!) : undefined;
  const offset = match ? fromString(match[2]!) : undefined;
  return time && offset ? { time, offset } : undefined;
}

/** The absolute time when it is inside the loaded recording, otherwise start + offset. */
export function resolveTimeLink(link: { time: Time; offset: Time }, start: Time, end: Time): Time {
  return isTimeInRangeInclusive(link.time, start, end)
    ? link.time
    : clampTime(add(start, link.offset), start, end);
}
