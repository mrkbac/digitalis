// SPDX-License-Identifier: MPL-2.0

import { gaugeReading, toNumber } from "./limits";

describe("toNumber", () => {
  it("reads int64 and uint64 fields, which decode as bigint", () => {
    expect(toNumber(42n)).toBe(42);
    expect(toNumber(-7n)).toBe(-7);
    expect(toNumber(18446744073709551615n)).toBe(2 ** 64);
  });

  it("reads numbers and numeric strings, NaN for anything else", () => {
    expect(toNumber(1.5)).toBe(1.5);
    expect(toNumber(" 3 ")).toBe(3);
    expect(toNumber("")).toBeNaN();
    expect(toNumber(true)).toBeNaN();
    expect(toNumber(undefined)).toBeNaN();
  });
});

describe("gaugeReading", () => {
  const limits = { min: -15, max: 15 };

  it("keeps the number of decimals for every value of a gauge", () => {
    const texts = [0.123, -9.99, 12.3, 150].map((v) => gaugeReading(v, limits, 9).reading.text);
    expect(texts).toEqual(["0.1", "-10.0", "12.3", "150.0"]);
  });

  it("has one text size for all values within the limits", () => {
    const wide = { min: -200000, max: 200000 };
    const scales = [0, -5, 200000, -200000].map((v) => gaugeReading(v, wide, 6.5).scale);
    expect(new Set(scales).size).toBe(1);
    expect(scales[0]).toBeLessThan(1);
    expect(gaugeReading(5, limits, 6.5).scale).toBe(1);
  });
});
