// SPDX-License-Identifier: MPL-2.0

import {
  countDecimals,
  parseVariableValue,
  scrubFor,
  usefulDecimals,
  valueKind,
} from "./variableValue";

describe("parseVariableValue", () => {
  it.each([
    [" 20 ", 20],
    ["true", true],
    ['"25"', "25"],
    ["#ff8800", "#ff8800"],
    ["front left", "front left"],
    ["null", "null"],
    ["1e999", "1e999"],
    ['{"x": 1}', { x: 1 }],
  ])("reads %s", (text, value) => {
    expect(parseVariableValue(text)).toEqual(value);
  });
});

describe("valueKind", () => {
  it.each([
    [1, "number"],
    [NaN, "json"],
    [false, "boolean"],
    ["#f80", "color"],
    ["#ff88001", "text"],
    ["two\nlines", "json"],
    [[1], "json"],
    [undefined, "json"],
  ])("of %s is %s", (value, kind) => {
    expect(valueKind(value)).toBe(kind);
  });
});

describe("countDecimals", () => {
  it.each([
    [25, 0],
    [0.25, 2],
    [-1.5, 1],
    [0.1 + 0.2, 1],
    [1e-9, 9],
    [1e21, 0],
    [1234567.891, 3],
    [1700000000.123456, 5],
  ])("of %d is %d", (value, decimals) => {
    expect(countDecimals(value)).toBe(decimals);
  });
});

describe("usefulDecimals", () => {
  it.each([
    [2.5, 1],
    [3.14159, 2],
    [1234567.891, 0],
    [1e-9, 9],
  ])("of %d is %d", (value, decimals) => {
    expect(usefulDecimals(value)).toBe(decimals);
  });
});

describe("scrubFor", () => {
  it.each([
    [0, 0, 1, 0],
    [25, 0, 1, 0],
    [40_000, 0, 1000, -2],
    [1.5, 1, 0.1, 1],
    [0.25, 2, 0.01, 2],
    [0, 2, 0.01, 2],
  ])("moves %d with %d decimals by %d", (value, decimals, step, precision) => {
    const scrub = scrubFor(value, decimals);
    expect(scrub.step).toBeCloseTo(step);
    expect(scrub.precision).toBe(precision);
  });
});
