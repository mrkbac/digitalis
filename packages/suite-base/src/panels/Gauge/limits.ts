// SPDX-License-Identifier: MPL-2.0

import { SteadyReading, steadyReading } from "@digitalis/suite-base/panels/shared/steadyReading";

import { GaugeConfig } from "./types";

/**
 * A numeric reading from a number, bigint (int64/uint64 fields) or numeric string; NaN for anything
 * else, including "".
 */
export function toNumber(value: unknown): number {
  return typeof value === "number" ||
    typeof value === "bigint" ||
    (typeof value === "string" && value.trim() !== "")
    ? Number(value)
    : NaN;
}

const finite = (v: number | undefined): v is number => v != undefined && Number.isFinite(v);

/** Min/max limits, or undefined when a field is cleared or max is not above min. */
export function validLimits({
  minValue,
  maxValue,
}: Pick<GaugeConfig, "minValue" | "maxValue">): { min: number; max: number } | undefined {
  return finite(minValue) && finite(maxValue) && maxValue > minValue
    ? { min: minValue, max: maxValue }
    : undefined;
}

/** Inclinometer thresholds, or undefined unless 0 < warning < critical < range ≤ 90. */
export function validAngles({
  angleRange,
  warningAngle,
  criticalAngle,
}: Pick<GaugeConfig, "angleRange" | "warningAngle" | "criticalAngle">):
  | { range: number; warning: number; critical: number }
  | undefined {
  return finite(angleRange) &&
    finite(warningAngle) &&
    finite(criticalAngle) &&
    warningAngle > 0 &&
    criticalAngle > warningAngle &&
    angleRange > criticalAngle &&
    angleRange <= 90
    ? { range: angleRange, warning: warningAngle, critical: criticalAngle }
    : undefined;
}

/** Wider texts are outliers: they shrink only themselves, not the values after them */
const MAX_REMEMBERED_WIDTH = 12;

/**
 * A live reading in the middle of the gauge. Its number of decimals follows from the limits, not
 * from the value, so that the decimal point stays in place. `scale` shrinks the text where the
 * limits or the value need more than `maxWidth` digits. `widest` remembers what the gauge has
 * shown, so that values beyond the limits don't change the size back and forth.
 */
export function gaugeReading(
  value: number,
  limits: { min: number; max: number } | undefined,
  { maxWidth, widest }: { maxWidth: number; widest: { width: number } },
): { reading: SteadyReading; scale: number } {
  const { min, max } = limits ?? { min: 0, max: 1 };
  const largest = Math.max(Math.abs(min), Math.abs(max));
  const decimals = largest <= 10 ? 2 : largest <= 10_000 ? 1 : 0;
  const read = (number: number) => steadyReading(number, { min, max, decimals });
  // Always with room for a sign, which must not change the size either
  const width = Math.max(read(-largest).width, read(-Math.abs(value)).width, widest.width);
  if (width <= MAX_REMEMBERED_WIDTH) {
    widest.width = width;
  }
  return { reading: read(value), scale: Math.min(1, maxWidth / width) };
}
