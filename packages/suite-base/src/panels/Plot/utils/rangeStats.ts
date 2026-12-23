// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Immutable } from "@digitalis/suite";
import type { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";

import type { CsvDataset } from "../builders/IDatasetsBuilder";

export type RangeStat = {
  configIndex: number;
  count: number;
  min: number;
  max: number;
  mean: number;
  rms: number;
  std: number;
};

/** Statistics of each series' samples with min <= x <= max. Series without samples are left out. */
export function computeRangeStats(
  datasets: Immutable<CsvDataset[]>,
  { min, max }: Immutable<Bounds1D>,
): RangeStat[] {
  const stats: RangeStat[] = [];
  for (const dataset of datasets) {
    let count = 0;
    let sum = 0;
    let sumSquares = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (const { x, y } of dataset.data) {
      if (x < min || x > max || !Number.isFinite(y)) {
        continue;
      }
      count += 1;
      sum += y;
      sumSquares += y * y;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    if (count === 0) {
      continue;
    }
    const mean = sum / count;
    stats.push({
      configIndex: dataset.configIndex,
      count,
      min: lo,
      max: hi,
      mean,
      rms: Math.sqrt(sumSquares / count),
      // Population standard deviation; clamp rounding noise below zero.
      std: Math.sqrt(Math.max(0, sumSquares / count - mean * mean)),
    });
  }
  return stats;
}
