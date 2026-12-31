// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import type { VariableValue } from "@digitalis/suite";

/** How a row shows a value and lets you change it. Everything else is edited as JSON. */
export type ValueKind = "number" | "boolean" | "color" | "text" | "json";

export const isHexColor = (text: string): boolean =>
  /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text);

export function valueKind(value: VariableValue): ValueKind {
  switch (typeof value) {
    case "number":
      return Number.isFinite(value) ? "number" : "json";
    case "boolean":
      return "boolean";
    case "string":
      if (isHexColor(value)) {
        return "color";
      }
      // A field of one line would drop the line breaks
      return /[\n\r]/.test(value) ? "json" : "text";
    default:
      return "json";
  }
}

/** What message paths can read after a `$`. */
export const isVariableName = (name: string): boolean => /^[\w-]+$/.test(name);

/** The value somebody means by `text`: JSON where it is JSON, else the text itself. */
export function parseVariableValue(text: string): VariableValue {
  const trimmed = text.trim();
  try {
    // JSON.parse turns 1e999 into Infinity, and a variable can't be null
    const value = JSON.parse(trimmed) as VariableValue | null;
    return value == undefined || value === Infinity || value === -Infinity ? trimmed : value;
  } catch {
    return trimmed;
  }
}

const magnitude = (value: number) => (value === 0 ? 0 : Math.floor(Math.log10(Math.abs(value))));

/** The decimals of `value`, without the noise of floating point: 0.30000000000000004 has one. */
export function countDecimals(value: number): number {
  const [mantissa = "", exponent = "0"] = String(Number(value.toPrecision(15))).split("e");
  return _.clamp((mantissa.split(".")[1]?.length ?? 0) - Number(exponent), 0, 100);
}

/** The decimals worth keeping while a number is dragged: three digits in total. */
export const usefulDecimals = (value: number): number =>
  Math.min(countDecimals(value), Math.max(0, 2 - magnitude(value)));

/**
 * How far dragging moves a number: in steps that fit its size, and at least one in its last decimal.
 * So 25 moves by ones, 0.25 by hundredths and 40,000 by thousands, landing on whole hundreds.
 */
export function scrubFor(value: number, decimals: number): { step: number; precision: number } {
  const exponent = value === 0 ? -decimals : Math.max(-decimals, magnitude(value) - 1);
  return { step: 10 ** exponent, precision: Math.min(1 - exponent, decimals) };
}

const PREVIEW_LENGTH = 200;

/** One line for a list or an object; the row cuts it to its width. */
export const previewValue = (value: VariableValue): string =>
  (JSON.stringify(value) ?? "").slice(0, PREVIEW_LENGTH);
