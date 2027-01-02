// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

/** A stretch with messages, in seconds since the epoch. `count` can be an estimate. */
export type CoverageSpan = { start: number; end: number; count: number };

export type TopicCoverageArgs = {
  topic: string;
  /** Pauses shorter than this many seconds are too short to matter, e.g. to be seen */
  resolution: number;
  abort?: AbortSignal;
};

/** Shorter pauses are no gap either: messages often arrive in bursts */
const MIN_GAP_SEC = 0.5;
/** How many usual intervals without a message make a gap */
const GAP_INTERVALS = 5;
/** A pause of more than this share of the whole time always shows, however rare the messages */
const MAX_JOINED_SHARE = 0.02;

/** Joins spans at most `maxPause` seconds apart; returns them in time order. */
export function joinSpans(spans: readonly CoverageSpan[], maxPause: number): CoverageSpan[] {
  const joined: CoverageSpan[] = [];
  for (const span of _.sortBy(spans, ({ start }) => start)) {
    const last = joined.at(-1);
    if (last && span.start - last.end <= maxPause) {
      last.end = Math.max(last.end, span.end);
      last.count += span.count;
    } else {
      joined.push({ ...span });
    }
  }
  return joined;
}

/** The spans of single messages, whose times in seconds are in order */
export function spansOfTimes(times: Iterable<number>, resolution: number): CoverageSpan[] {
  const spans: CoverageSpan[] = [];
  let last: CoverageSpan | undefined;
  for (const time of times) {
    if (last && time - last.end <= resolution) {
      last.end = time;
      last.count++;
    } else {
      last = { start: time, end: time, count: 1 };
      spans.push(last);
    }
  }
  return spans;
}

/** The usual time between two messages, undefined with fewer than two */
function usualInterval(spans: readonly CoverageSpan[]): number | undefined {
  const intervals = spans.flatMap(({ start, end, count }, i) => {
    const next = spans[i + 1];
    if (next) {
      return [{ interval: (next.start - start) / count, count }];
    }
    return count > 1 ? [{ interval: (end - start) / (count - 1), count: count - 1 }] : [];
  });
  const half = _.sumBy(intervals, ({ count }) => count) / 2;
  let seen = 0;
  return _.sortBy(intervals, ({ interval }) => interval).find(({ count }) => {
    seen += count;
    return seen >= half;
  })?.interval;
}

/**
 * Where messages are missing in the recording from `start` to `end`, in seconds. Not where they
 * come about as often as usual, so a slow but steady topic has no gaps. Messages far apart on the
 * whole timeline have a gap between them, however regular.
 */
export function findGaps(
  spans: readonly CoverageSpan[],
  { start, end, resolution }: { start: number; end: number; resolution: number },
): { start: number; end: number }[] {
  const joined = joinSpans(spans, resolution);
  const interval = usualInterval(joined) ?? 0;
  const maxPause = Math.max(
    resolution,
    Math.min(Math.max(GAP_INTERVALS * interval, MIN_GAP_SEC), MAX_JOINED_SHARE * (end - start)),
  );
  const gaps: { start: number; end: number }[] = [];
  let from = start;
  for (const span of joined) {
    if (span.start - from > maxPause) {
      gaps.push({ start: from, end: span.start });
    }
    from = Math.max(from, span.end);
  }
  if (end - from > maxPause) {
    gaps.push({ start: from, end });
  }
  return gaps;
}
