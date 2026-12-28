// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

export type Range = {
  /** inclusive */
  start: number;
  /** exclusive */
  end: number;
};

export function isRangeCoveredByRanges(
  queryRange: Range,
  nonOverlappingMergedAndSortedRanges: Range[],
): boolean {
  for (const range of nonOverlappingMergedAndSortedRanges) {
    if (queryRange.end <= range.start) {
      return false;
    }
    if (queryRange.start >= range.start && queryRange.end <= range.end) {
      return true;
    }
  }
  return false;
}

/** Whether two ranges share more than an edge. */
export function isOverlapping(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Merge ranges that overlap or touch. `ranges` must be sorted by `start`. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  let last: Range | undefined;
  for (const { start, end } of ranges) {
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      last = { start, end };
      merged.push(last);
    }
  }
  return merged;
}

/** Get the parts of `bounds` that are NOT covered by `ranges`, which must be sorted by `start`. */
export function missingRanges(bounds: Range, ranges: readonly Range[]): Range[] {
  const missing: Range[] = [];
  let { start } = bounds;
  for (const range of ranges) {
    if (range.start === range.end || !isOverlapping(range, bounds)) {
      continue;
    }
    if (range.start > start) {
      missing.push({ start, end: range.start });
    }
    start = Math.max(start, range.end);
  }
  if (start < bounds.end) {
    missing.push({ start, end: bounds.end });
  }
  return missing;
}
