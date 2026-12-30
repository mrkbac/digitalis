// SPDX-License-Identifier: MPL-2.0

import { CsvDataset } from "../builders/IDatasetsBuilder";
import { computeRangeStats, computeSeriesStats } from "./rangeStats";
import { SampleGroups } from "./sampleGroups";

function dataset(configIndex: number, points: [number, number][]): CsvDataset {
  return {
    label: `/topic.value${configIndex}`,
    configIndex,
    data: points.map(([x, y]) => ({ x, y, receiveTime: { sec: x, nsec: 0 }, value: y })),
  };
}

describe("computeRangeStats", () => {
  it("summarizes the samples inside the range, edges included", () => {
    // GIVEN samples from 0 s to 4 s
    const datasets = [
      dataset(2, [
        [0, 100],
        [1, 1],
        [2, 3],
        [3, -1],
        [4, 100],
      ]),
    ];

    // WHEN the range is 1 s to 3 s
    const [stat] = computeRangeStats(datasets, { min: 1, max: 3 });

    // THEN only the three samples inside count
    expect(stat).toEqual({
      configIndex: 2,
      count: 3,
      min: -1,
      max: 3,
      mean: 1,
      rms: Math.sqrt(11 / 3),
      std: Math.sqrt(11 / 3 - 1),
    });
  });

  it("gives the same standard deviation far from zero", () => {
    // GIVEN the same small variation around zero and around a large offset
    const values = [0, 0.125, 0.25];
    const [near, far] = [0, 1_770_000_000].map((offset, i) =>
      dataset(
        i,
        values.map((y, x) => [x, offset + y]),
      ),
    );

    // WHEN both are measured
    const stats = computeRangeStats([near!, far!], { min: 0, max: 2 });

    // THEN the offset does not change the spread
    const std = Math.sqrt((2 * 0.125 ** 2) / 3);
    expect(stats[0]!.std).toBeCloseTo(std, 12);
    expect(stats[1]!.std).toBeCloseTo(std, 12);
  });

  it("skips line breaks and series without samples in the range", () => {
    // GIVEN one series with a NaN line break and one that ends before the range
    const datasets = [
      dataset(0, [
        [1, NaN],
        [2, 4],
      ]),
      dataset(1, [[0, 1]]),
    ];

    // WHEN the range is 1 s to 2 s
    const stats = computeRangeStats(datasets, { min: 1, max: 2 });

    // THEN only the finite sample of the first series counts
    expect(stats).toEqual([{ configIndex: 0, count: 1, min: 4, max: 4, mean: 4, rms: 4, std: 0 }]);
  });
});

describe("computeSeriesStats", () => {
  it("gives groups of a constant signal no deviation", () => {
    // GIVEN three samples of 0.1 in one row: 0.1 * 3 / 3 is not 0.1 in floating point
    const xs = Float64Array.of(0, 1, 2);
    const ys = Float64Array.of(0.1, 0.1, 0.1);
    const groups = new SampleGroups();
    groups.merge(1, 0, xs, ys);
    groups.merge(2, 0, xs, ys);

    const stat = computeSeriesStats(0, xs, ys, 0, 1, { min: 0, max: 2 }, groups);

    expect(stat).toMatchObject({ count: 3, std: 0 });
  });
});
