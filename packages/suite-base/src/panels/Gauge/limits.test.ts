// SPDX-License-Identifier: MPL-2.0

import { toNumber } from "./limits";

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
