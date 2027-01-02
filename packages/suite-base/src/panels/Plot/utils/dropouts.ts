// SPDX-License-Identifier: MPL-2.0

/** Shorter pauses are never a dropout: messages often arrive in bursts */
const MIN_DROPOUT_SEC = 0.5;
/** How many usual intervals a pause has to last */
const USUAL_INTERVALS = 5;
/** Intervals looked at on each side of a pause, and how many of a full side may be long too */
const SIDE_INTERVALS = 16;
const MAX_LONG_SHARE = 0.2;
const MIN_SIDE_INTERVALS = 3;
/** This many similar pauses soon before or after a pause make it part of the series' rhythm */
const RHYTHM_PAUSES = 3;
/** Share of a pause that another one has to last to be similar: shorter outages are no rhythm */
const SIMILAR_SHARE = 0.5;

/**
 * Rows in (start, end) that come after a dropout: the series had samples at a usual interval, then
 * none for much longer. "Usual" is what most of the intervals next to the pause stay below, on its
 * slower side, so a series that is irregular by nature, or that changes its rate, has no dropouts.
 * Nor has one that sends in bursts: its pauses come back all the time.
 *
 * `xs` are sorted times in seconds of `count` rows, several of which can share a time. Pauses
 * shorter than `minWidth` are skipped.
 */
export function findDropouts(
  xs: Float64Array,
  start: number,
  end: number,
  count: number,
  minWidth = 0,
): number[] {
  const minDropout = Math.max(MIN_DROPOUT_SEC, minWidth);
  const out: number[] = [];
  for (let i = start + 1; i < end; i++) {
    const pause = xs[i]! - xs[i - 1]!;
    if (pause < minDropout) {
      continue;
    }
    const before = countShortIntervals(xs, i - 1, -1, count, pause);
    const after = before > 0 ? countShortIntervals(xs, i, 1, count, pause) : 0;
    if (after > 0 && Math.max(before, after) >= MIN_SIDE_INTERVALS) {
      out.push(i);
    }
  }
  return out;
}

/**
 * How many intervals from row `from` on in `direction` are usual ones next to `pause`, up to
 * SIDE_INTERVALS. 0 if the pause isn't unusual there, or there are no intervals to tell.
 */
function countShortIntervals(
  xs: Float64Array,
  from: number,
  direction: 1 | -1,
  count: number,
  pause: number,
): number {
  const long = pause / USUAL_INTERVALS;
  const reach = pause * USUAL_INTERVALS;
  let intervals = 0;
  let longOnSide = 0;
  let similar = 0;
  for (let i = from + direction; i >= 0 && i < count; i += direction) {
    const interval = Math.abs(xs[i]! - xs[i - direction]!);
    if (interval === 0) {
      continue;
    }
    const isNear = Math.abs(xs[i - direction]! - xs[from]!) <= reach;
    if (intervals >= SIDE_INTERVALS && !isNear) {
      break;
    }
    intervals++;
    if (interval >= long && intervals <= SIDE_INTERVALS) {
      longOnSide++;
    }
    if (interval >= pause * SIMILAR_SHARE && isNear) {
      similar++;
      if (similar >= RHYTHM_PAUSES) {
        return 0;
      }
    }
  }
  const side = Math.min(intervals, SIDE_INTERVALS);
  return longOnSide <= side * MAX_LONG_SHARE ? side - longOnSide : 0;
}
