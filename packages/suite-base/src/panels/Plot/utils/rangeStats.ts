// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Immutable } from "@digitalis/suite";
import type { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";

import type { CsvDataset } from "../builders/IDatasetsBuilder";
import { SampleGroups } from "./sampleGroups";

export type RangeStat = {
  configIndex: number;
  count: number;
  min: number;
  max: number;
  mean: number;
  rms: number;
  std: number;
};

const NO_GROUPS = new SampleGroups();

/** Statistics of each series' samples with min <= x <= max. Series without samples are left out. */
export function computeRangeStats(
  datasets: Immutable<CsvDataset[]>,
  range: Immutable<Bounds1D>,
): RangeStat[] {
  return datasets.flatMap(({ configIndex, data }) => {
    const xs = data.map(({ x }) => x);
    const ys = data.map(({ y }) => y);
    return computeSeriesStats(configIndex, xs, ys, 0, data.length, range) ?? [];
  });
}

/**
 * Statistics of the finite values in rows [start, end) with min <= x <= max. Undefined when there
 * are none. A row counts as all samples in its group, at their mean x.
 */
export function computeSeriesStats(
  configIndex: number,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  start: number,
  end: number,
  { min, max }: Immutable<Bounds1D>,
  groups: SampleGroups = NO_GROUPS,
): RangeStat | undefined {
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  let lo = Infinity;
  let hi = -Infinity;
  // Welford's running mean and squared differences from it. The difference of the mean square and
  // the squared mean loses all precision when values are large compared to their spread.
  let runningMean = 0;
  let squaredDeviations = 0;
  for (let i = start; i < end; i++) {
    const group = groups.get(i, xs[i]!, ys[i]!);
    const { count: n, meanX, mean } = group;
    if (n === 0 || !(meanX >= min && meanX <= max)) {
      continue;
    }
    const before = count;
    count += n;
    sum += mean * n;
    sumSquares += group.squaredDeviations + mean * mean * n;
    lo = group.min < lo ? group.min : lo;
    hi = group.max > hi ? group.max : hi;
    const delta = mean - runningMean;
    // Written so that rounding can't make the sum negative
    squaredDeviations += group.squaredDeviations + (delta * delta * before * n) / count;
    runningMean = before === 0 ? mean : runningMean + (delta * n) / count;
  }
  if (count === 0) {
    return undefined;
  }
  return {
    configIndex,
    count,
    min: lo,
    max: hi,
    mean: sum / count,
    rms: Math.sqrt(sumSquares / count),
    // Population standard deviation
    std: Math.sqrt(squaredDeviations / count),
  };
}
