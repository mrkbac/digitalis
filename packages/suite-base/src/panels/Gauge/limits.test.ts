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
  const read = (value: number, range = limits, widest = { width: 0 }) =>
    gaugeReading(value, range, { maxWidth: 6.5, widest });

  it("keeps the number of decimals for every value of a gauge", () => {
    const texts = [0.123, -9.99, 12.3, 150].map((value) => read(value).reading.text);
    expect(texts).toEqual(["0.1", "-10.0", "12.3", "150.0"]);
  });

  it("has one text size for all values within the limits", () => {
    const wide = { min: -200000, max: 200000 };
    const scales = [0, -5, 200000, -200000].map((value) => read(value, wide).scale);
    expect(new Set(scales).size).toBe(1);
    expect(scales[0]).toBeLessThan(1);
    expect(read(5).scale).toBe(1);
  });

  it("keeps the size it needed for a value beyond the limits, except for an outlier", () => {
    const widest = { width: 0 };
    const { scale } = read(1234, limits, widest);
    expect(scale).toBeLessThan(1);
    expect(read(-1234, limits, widest).scale).toBe(scale);
    expect(read(5, limits, widest).scale).toBe(scale);

    expect(read(1e20, limits, widest).scale).toBeLessThan(scale);
    expect(read(5, limits, widest).scale).toBe(scale);
  });
});
