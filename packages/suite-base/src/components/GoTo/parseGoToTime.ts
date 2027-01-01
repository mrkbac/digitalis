// SPDX-License-Identifier: MPL-2.0

import { type Time, compare, fromRFC3339String } from "@foxglove/rostime";

import { parseSeekInput } from "@digitalis/suite-base/components/CommandPalette/commands";
import { formatDate, parseTimeStr } from "@digitalis/suite-base/util/formatTime";
import parseFuzzyRosTime from "@digitalis/suite-base/util/parseFuzzyRosTime";

const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}(\s|$)/;
// Seconds or nanoseconds since 1970, which a float can't hold exactly
const EPOCH_RE = /^\d{9,}(\.\d+)?$/;
const CLOCK_RE = /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** Whether `text` is a time, or the start of one while it is typed, and no message path */
export function looksLikeTime(text: string): boolean {
  return (
    /^[+-]?\d[\d:.]*\s*([hms]|ms)?$/.test(text.trim()) || /^\d{4}-[\d\-:.TZ\sAPMapm]*/.test(text)
  );
}

/**
 * The time meant by `text`: what parseSeekInput reads (`1:30` and `90s` from the start, `+5s` from
 * the current time), a date and time as the app shows or copies it, or a time of day like
 * `14:03:20` where the recording is too short for that to be an offset. Undefined if it is no time;
 * it can be outside the recording.
 */
export function parseGoToTime(
  input: string,
  range: { start: Time; end: Time; current: Time },
  timezone: string | undefined,
): Time | undefined {
  const text = input.trim();
  if (ISO_RE.test(text)) {
    return fromRFC3339String(text);
  }
  if (DATE_RE.test(text)) {
    return parseTimeStr(text, timezone);
  }
  if (EPOCH_RE.test(text)) {
    return parseFuzzyRosTime(text);
  }
  // Without an end, which it would be clamped to
  const time = parseSeekInput(text, { ...range, end: { sec: Infinity, nsec: 0 } });
  if (!time) {
    return undefined;
  }
  if (time.relative) {
    return compare(time.time, range.end) > 0 ? range.end : time.time;
  }
  if (CLOCK_RE.test(text) && compare(time.time, range.end) > 0) {
    for (const day of [range.start, range.end]) {
      const ofDay = parseTimeStr(`${formatDate(day, timezone)} ${text}`, timezone);
      if (ofDay && compare(ofDay, range.start) >= 0 && compare(ofDay, range.end) <= 0) {
        return ofDay;
      }
    }
  }
  return time.time;
}
