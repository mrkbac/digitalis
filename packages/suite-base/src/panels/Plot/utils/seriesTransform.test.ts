// SPDX-License-Identifier: MPL-2.0

import {
  drawnY,
  fitTransform,
  formatTransform,
  seriesTransform,
  shiftTransform,
  toValueBounds,
  transformToSettings,
  zoomTransform,
} from "./seriesTransform";

/** 1 unit per pixel, 0 at the bottom */
const axis = { min: 0, max: 300, top: 10, bottom: 310, log: false };
const logAxis = { min: 1, max: 1000, top: 0, bottom: 300, log: true };
const identity = { scale: 1, offset: 0 };

describe("seriesTransform", () => {
  it("is unset for a series drawn at its values", () => {
    expect(seriesTransform({})).toBeUndefined();
    expect(seriesTransform({ yScale: 1, yOffset: 0 })).toBeUndefined();
    expect(seriesTransform({ yScale: 0 })).toBeUndefined();
    expect(seriesTransform({ yScale: NaN, yOffset: Infinity })).toBeUndefined();
  });

  it("fills in the other setting, and leaves out what does nothing when saved", () => {
    expect(seriesTransform({ yScale: 2 })).toEqual({ scale: 2, offset: 0 });
    expect(seriesTransform({ yOffset: -3 })).toEqual({ scale: 1, offset: -3 });
    expect(transformToSettings({ scale: 2, offset: 0 })).toEqual({ yScale: 2, yOffset: undefined });
  });
});

describe("toValueBounds", () => {
  it("finds the values between axis bounds, also of a flipped or half bounded series", () => {
    expect(toValueBounds(undefined, { min: 1, max: 2 })).toEqual({ min: 1, max: 2 });
    expect(toValueBounds({ scale: 2, offset: 10 }, { min: 10, max: 30 })).toEqual({
      min: 0,
      max: 10,
    });
    expect(toValueBounds({ scale: -1, offset: 0 }, { min: 1, max: 2 })).toEqual({
      min: -2,
      max: -1,
    });
    expect(toValueBounds({ scale: -1, offset: 0 }, { min: 1 })).toEqual({ max: -1 });
  });
});

describe("moving a series by hand", () => {
  it("shifts by the pixels dragged", () => {
    expect(shiftTransform({ scale: 3, offset: 5 }, axis, 20)).toEqual({ scale: 3, offset: 25 });
  });

  it("scales around the cursor", () => {
    const next = zoomTransform({ scale: 3, offset: 10 }, axis, 2, 210);
    // The value 30 is drawn at y 100, where the cursor is
    expect(next.scale).toBe(6);
    expect(drawnY(next, 30)).toBeCloseTo(100);
  });

  it("only scales on a log axis, and comes back where it was", () => {
    const up = shiftTransform(identity, logAxis, 100);
    expect(up).toEqual({ scale: 10, offset: 0 });
    expect(shiftTransform(up, logAxis, -100)).toEqual(identity);
    expect(zoomTransform(identity, logAxis, 2, 0)).toEqual({ scale: 2, offset: 0 });
  });

  it("ignores moves that lead nowhere", () => {
    expect(shiftTransform(identity, { ...axis, bottom: axis.top }, 5)).toBe(identity);
    expect(zoomTransform(identity, axis, 0, 50)).toBe(identity);
  });
});

describe("fitTransform", () => {
  it.each([
    ["small", { min: -0.02, max: 0.1 }],
    ["large", { min: 1_700_000_000, max: 1_700_000_050 }],
  ])("fills the axis with %s values", (_name, range) => {
    const fitted = fitTransform(axis, range)!;
    expect(Math.abs(drawnY(fitted, range.min) - 15)).toBeLessThan(0.5);
    expect(Math.abs(drawnY(fitted, range.max) - 285)).toBeLessThan(0.5);
  });

  it("puts a constant in the middle", () => {
    expect(fitTransform(axis, { min: 7, max: 7 })).toEqual({ scale: 1, offset: 143 });
  });

  it("centers on a log axis, or puts the largest at the top if others have no place on it", () => {
    expect(fitTransform(logAxis, { min: 0.01, max: 0.1 })).toEqual({ scale: 1000, offset: 0 });
    expect(fitTransform(logAxis, { min: -1, max: 2 })).toEqual({ scale: 500, offset: 0 });
    expect(fitTransform(logAxis, { min: -1, max: 0 })).toBeUndefined();
  });
});

describe("formatTransform", () => {
  it.each([
    [undefined, ""],
    [{ scale: 3000, offset: 0 }, "×3000"],
    [{ scale: 1, offset: -12.345 }, "−12.3"],
    [{ scale: 0.00012344, offset: 5 }, "×0.000123 +5"],
  ])("formats %o", (transform, expected) => {
    expect(formatTransform(transform)).toBe(expected);
  });
});
