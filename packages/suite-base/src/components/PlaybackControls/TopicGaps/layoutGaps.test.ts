// SPDX-License-Identifier: MPL-2.0

import { layoutGaps, layoutMarks } from "./layoutGaps";

const RANGE = { start: 1000, end: 2000 };
const lay = (gaps: [number, number][]) =>
  layoutGaps(
    gaps.map(([start, end]) => ({ start, end })),
    RANGE,
    100,
  ).map(({ left, right }) => [left, right]);

describe("layoutGaps", () => {
  it("keeps 2 px for a single message between gaps and at the edges", () => {
    expect(
      lay([
        [1000, 1500],
        [1500, 2000],
      ]),
    ).toEqual([
      [0, 49],
      [51, 100],
    ]);
    expect(lay([[1001, 1999]])).toEqual([[2, 98]]);
  });

  it("draws the whole bar without messages, and nothing for gaps too short to see", () => {
    expect(lay([[1000, 2000]])).toEqual([[0, 100]]);
    expect(lay([[1100, 1105]])).toEqual([]);
  });
});

describe("layoutMarks", () => {
  it("marks a few messages between gaps and at the edges, not long stretches", () => {
    const gap = (left: number, right: number) => ({ left, right, gap: { start: 0, end: 1 } });
    expect(layoutMarks([gap(2, 30), gap(32, 50), gap(70, 100)], 100)).toEqual([
      { left: 0, right: 2 },
      { left: 30, right: 32 },
    ]);
    expect(layoutMarks([gap(0, 98)], 100)).toEqual([{ left: 98, right: 100 }]);
    expect(layoutMarks([], 3)).toEqual([]);
  });
});
