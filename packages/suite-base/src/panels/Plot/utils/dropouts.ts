// SPDX-License-Identifier: MPL-2.0

/** Shorter pauses are never a dropout: messages often arrive in bursts */
const MIN_DROPOUT_SEC = 0.5;
/** How many usual intervals a pause has to last */
const USUAL_INTERVALS = 5;
/** Intervals looked at on each side of a pause, and how many of a full side may be long too */
const SIDE_INTERVALS = 16;
const MAX_LONG_SHARE = 0.2;
const MIN_SIDE_INTERVALS = 3;

/**
 * Rows in (start, end) that come after a dropout: the series had samples at a usual interval, then
 * none for much longer. "Usual" is what most of the intervals next to the pause stay below, on its
 * slower side, so a series that is irregular by nature, or that changes its rate, has no dropouts.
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
    const long = pause / USUAL_INTERVALS;
    const before = isUsuallyShorter(xs, i - 1, -1, count, long);
    const after = before === false ? false : isUsuallyShorter(xs, i, 1, count, long);
    if (before !== false && after !== false && (before ?? after) === true) {
      out.push(i);
    }
  }
  return out;
}

/**
 * Whether most intervals from row `from` on in `direction` are shorter than `long`. Undefined with
 * too few of them to tell.
 */
function isUsuallyShorter(
  xs: Float64Array,
  from: number,
  direction: 1 | -1,
  count: number,
  long: number,
): boolean | undefined {
  let intervals = 0;
  let longOnes = 0;
  for (
    let i = from + direction;
    i >= 0 && i < count && intervals < SIDE_INTERVALS;
    i += direction
  ) {
    const interval = Math.abs(xs[i]! - xs[i - direction]!);
    if (interval === 0) {
      continue;
    }
    intervals++;
    if (interval >= long && ++longOnes > SIDE_INTERVALS * MAX_LONG_SHARE) {
      return false;
    }
  }
  return intervals < MIN_SIDE_INTERVALS ? undefined : longOnes <= intervals * MAX_LONG_SHARE;
}
