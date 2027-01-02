// SPDX-License-Identifier: MPL-2.0

export type Gap = { start: number; end: number };
/** A gap as drawn, from `left` to `right` in px */
export type DrawnGap = { left: number; right: number; gap: Gap };

/** Even a single message stays visible between two gaps */
const MIN_MESSAGE_PX = 2;
const MIN_GAP_PX = 1;
const MAX_MARK_PX = 4;

/** Lays gaps (in order, as seconds) out on `width` px for the time from `start` to `end`. */
export function layoutGaps(gaps: readonly Gap[], { start, end }: Gap, width: number): DrawnGap[] {
  if (end <= start || width <= 0) {
    return [];
  }
  const toPx = (time: number) => ((time - start) / (end - start)) * width;
  const drawn = gaps.map((gap) => ({ left: toPx(gap.start), right: toPx(gap.end), gap }));
  // Widens the messages before, between and after the gaps, at the cost of the gaps
  for (let i = 0; i <= drawn.length; i++) {
    const before = drawn[i - 1];
    const after = drawn[i];
    const from = before ? before.right : 0;
    const to = after ? after.left : width;
    const missing = MIN_MESSAGE_PX - (to - from);
    // At an edge of the bar, only where messages are: a gap can go up to it
    const hasMessages = (before != undefined && after != undefined) || to > from;
    if (missing <= 0 || !hasMessages) {
      continue;
    }
    if (before && after) {
      before.right -= missing / 2;
      after.left += missing / 2;
    } else if (before) {
      before.right -= missing;
    } else if (after) {
      after.left += missing;
    }
  }
  return drawn.filter(({ left, right }) => right - left >= MIN_GAP_PX);
}

/** The few messages between gaps, as drawn: too short to see unless they stand out */
export function layoutMarks(
  drawn: readonly DrawnGap[],
  width: number,
): { left: number; right: number }[] {
  if (drawn.length === 0) {
    return [];
  }
  return [...drawn, undefined]
    .map((gap, i) => ({ left: drawn[i - 1]?.right ?? 0, right: gap?.left ?? width }))
    .filter(({ left, right }) => right > left && right - left <= MAX_MARK_PX);
}
