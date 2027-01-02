// SPDX-License-Identifier: MPL-2.0

import { type Time, add, compare, fromMillis, fromRFC3339String } from "@foxglove/rostime";

import { parseSeekInput } from "@digitalis/suite-base/components/CommandPalette/commands";
import { formatDate, parseTimeStr } from "@digitalis/suite-base/util/formatTime";
import parseFuzzyRosTime from "@digitalis/suite-base/util/parseFuzzyRosTime";

const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
const ISO_ZONE_RE = /(Z|[+-]\d{2}(:?\d{2})?)$/i;
const DATE_RE = /^\d{4}-\d{1,2}-\d{1,2}(\s|$)/;
// Seconds or nanoseconds since 1970, which a float can't hold exactly
const EPOCH_RE = /^\d{9,}(\.\d+)?$/;
const CLOCK_RE = /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/;
// As the app shows it, e.g. `2:03:20.000 PM UTC`
const CLOCK_12H_RE = /^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*[AP]M?(\s.*)?$/i;
const ONE_MILLISECOND: Time = Object.freeze({ sec: 0, nsec: 1e6 });

/** Whether `text` is a time, or the start of one while it is typed, and no message path */
export function looksLikeTime(text: string): boolean {
  const trimmed = text.trim();
  return (
    /^[+-]?\d[\d:.]*\s*([hms]|ms)?$/.test(trimmed) ||
    /^\d{4}-[\d\-:.TZ\sAPMapm]*/.test(trimmed) ||
    CLOCK_12H_RE.test(trimmed)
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
  const time = parseTime(input.trim(), range, timezone);
  // Shown times have milliseconds only, so the shown start is a little before the real one
  return time &&
    compare(time, range.start) < 0 &&
    compare(add(time, ONE_MILLISECOND), range.start) > 0
    ? range.start
    : time;
}

function parseTime(
  text: string,
  range: { start: Time; end: Time; current: Time },
  timezone: string | undefined,
): Time | undefined {
  if (ISO_RE.test(text)) {
    if (!ISO_ZONE_RE.test(text)) {
      return parseTimeStr(text.replace("T", " "), timezone);
    }
    const ms = Date.parse(text);
    return fromRFC3339String(text) ?? (Number.isNaN(ms) ? undefined : fromMillis(ms));
  }
  if (DATE_RE.test(text)) {
    return parseTimeStr(text, timezone);
  }
  if (EPOCH_RE.test(text)) {
    return parseFuzzyRosTime(text);
  }
  if (CLOCK_12H_RE.test(text)) {
    if (!/[AP]M/i.test(text)) {
      // Still being typed
      return undefined;
    }
    return (
      timeOfDay(text, range, timezone) ??
      parseTimeStr(`${formatDate(range.start, timezone)} ${text}`, timezone)
    );
  }
  // Without an end, which it would be clamped to
  const time = parseSeekInput(text, { ...range, end: { sec: Infinity, nsec: 0 } });
  if (!time) {
    return undefined;
  }
  if (time.relative) {
    return compare(time.time, range.end) > 0 ? range.end : time.time;
  }
  const ofDay =
    CLOCK_RE.test(text) && compare(time.time, range.end) > 0
      ? timeOfDay(text, range, timezone)
      : undefined;
  return ofDay ?? time.time;
}

/** A time of day on the day of the start or end, if it is in the recording */
function timeOfDay(
  clock: string,
  { start, end }: { start: Time; end: Time },
  timezone: string | undefined,
): Time | undefined {
  for (const day of [start, end]) {
    const time = parseTimeStr(`${formatDate(day, timezone)} ${clock}`, timezone);
    if (time && compare(add(time, ONE_MILLISECOND), start) > 0 && compare(time, end) <= 0) {
      return time;
    }
  }
  return undefined;
}
