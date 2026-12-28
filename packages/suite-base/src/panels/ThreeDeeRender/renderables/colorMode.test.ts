// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { typicalRange } from "./colorMode";

describe("typicalRange", () => {
  it("ignores a few extreme values", () => {
    // 0 to 99, and one very bright reflector per hundred points
    const values = Float32Array.from({ length: 101_000 }, (_, i) =>
      i % 101 === 100 ? 100_000 : i % 101,
    );
    const [min, max] = typicalRange(values)!;
    expect(min).toBeGreaterThan(-10);
    expect(min).toBeLessThan(0);
    expect(max).toBeGreaterThan(90);
    expect(max).toBeLessThan(100);
  });

  it("starts 7 % below the lowest typical value", () => {
    expect(typicalRange([100, 200])).toEqual([93, 200]);
  });

  it("skips values that aren't finite", () => {
    expect(typicalRange([Number.NaN, 0, 100, Infinity, -Infinity])).toEqual([
      -7.000000000000001, 100,
    ]);
  });

  it.each([[[]], [[5, 5, 5]], [[Number.NaN]]])("has no range for %j", (values) => {
    expect(typicalRange(values)).toBeUndefined();
  });
});
