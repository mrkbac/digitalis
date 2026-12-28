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

import { isOverlapping, isRangeCoveredByRanges, mergeRanges, missingRanges, Range } from "./ranges";

describe("ranges", () => {
  describe("isRangeCoveredByRanges", () => {
    it("returns true if there is a range that fully contains the queryRange", () => {
      expect(
        isRangeCoveredByRanges({ start: 5, end: 7 }, [
          { start: 0, end: 1 },
          { start: 4, end: 10 },
          { start: 12, end: 20 },
        ]),
      ).toEqual(true);
      expect(isRangeCoveredByRanges({ start: 5, end: 7 }, [{ start: 5, end: 7 }])).toEqual(true);
    });

    it("returns false if there is no range that fully contains the queryRange", () => {
      expect(isRangeCoveredByRanges({ start: 5, end: 7 }, [{ start: 0, end: 1 }])).toEqual(false);
      expect(
        isRangeCoveredByRanges({ start: 5, end: 7 }, [
          { start: 3, end: 6 },
          { start: 7, end: 10 },
        ]),
      ).toEqual(false);
    });
  });

  describe("missingRanges", () => {
    it("returns the bounds when `ranges` is empty", () => {
      const bounds = { start: 0, end: 10 };
      const ranges: Range[] = [];
      expect(missingRanges(bounds, ranges)).toEqual([bounds]);
    });

    it("returns the complement of the ranges within the bounds", () => {
      const bounds = { start: 0, end: 10 };
      const ranges = [
        { start: 1, end: 2 },
        { start: 7, end: 9 },
      ];
      expect(missingRanges(bounds, ranges)).toEqual([
        { start: 0, end: 1 },
        { start: 2, end: 7 },
        { start: 9, end: 10 },
      ]);
    });

    it("works with ranges outside of the bounds", () => {
      const bounds = { start: 0, end: 10 };
      const ranges = [
        { start: -10, end: 2 },
        { start: 7, end: 20 },
      ];
      expect(missingRanges(bounds, ranges)).toEqual([{ start: 2, end: 7 }]);
    });

    it("ignores empty ranges and accepts ranges that overlap each other", () => {
      const bounds = { start: 0, end: 10 };
      expect(missingRanges(bounds, [{ start: 5, end: 5 }])).toEqual([bounds]);
      expect(
        missingRanges(bounds, [
          { start: 1, end: 8 },
          { start: 2, end: 3 },
          { start: 4, end: 9 },
        ]),
      ).toEqual([
        { start: 0, end: 1 },
        { start: 9, end: 10 },
      ]);
    });

    it("returns nothing when the bounds are covered or empty", () => {
      expect(missingRanges({ start: 2, end: 8 }, [{ start: 0, end: 10 }])).toEqual([]);
      expect(missingRanges({ start: 5, end: 5 }, [])).toEqual([]);
    });
  });

  describe("mergeRanges", () => {
    it("merges ranges that overlap or touch, and keeps gaps", () => {
      const ranges = [
        { start: 0, end: 2 },
        { start: 2, end: 4 },
        { start: 3, end: 6 },
        { start: 7, end: 8 },
      ];
      expect(mergeRanges(ranges)).toEqual([
        { start: 0, end: 6 },
        { start: 7, end: 8 },
      ]);
      // The input stays as it was
      expect(ranges[0]).toEqual({ start: 0, end: 2 });
      expect(mergeRanges([])).toEqual([]);
    });

    it("merges several ranges that lie within a longer one", () => {
      expect(
        mergeRanges([
          { start: 0, end: 10 },
          { start: 1, end: 2 },
          { start: 5, end: 6 },
        ]),
      ).toEqual([{ start: 0, end: 10 }]);
    });
  });

  describe("isOverlapping", () => {
    it("needs more than a shared edge", () => {
      expect(isOverlapping({ start: 0, end: 5 }, { start: 4, end: 9 })).toEqual(true);
      expect(isOverlapping({ start: 4, end: 9 }, { start: 0, end: 5 })).toEqual(true);
      expect(isOverlapping({ start: 0, end: 5 }, { start: 5, end: 9 })).toEqual(false);
    });
  });
});
