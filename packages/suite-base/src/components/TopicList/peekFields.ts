// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { formatValue } from "@digitalis/suite-base/panels/Watch/format";
import { isTypedArray } from "@digitalis/suite-base/types/isTypedArray";
import { formatDurationCompact } from "@digitalis/suite-base/util/formatTime";
import { isAbsoluteTime, stampToTime } from "@digitalis/suite-base/util/time";

export type PeekField = { path: string; label: string; value: string };

/** Vectors, quaternions, colors: numbers that are read together */
const MAX_NUMBERS_ON_ONE_LINE = 4;

/** A robot description can have thousands of lines */
const MAX_TEXT_LINES = 10;
const MAX_TEXT_LENGTH = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value != undefined &&
    !Array.isArray(value) &&
    !ArrayBuffer.isView(value)
  );
}

function formatScalar(value: unknown): string {
  if (typeof value === "string") {
    if (value === "") {
      return '""';
    }
    const start = value.slice(0, MAX_TEXT_LENGTH).split("\n").slice(0, MAX_TEXT_LINES).join("\n");
    return start.length < value.trimEnd().length ? `${start}…` : start;
  }
  // 8 digits show a 32-bit float as it was written, and a latitude to the meter
  if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value)) {
    return String(Number(value.toPrecision(8)));
  }
  return formatValue(value, undefined);
}

/** The text of a value that takes one line, or undefined for one with fields of its own. */
export function formatPeekValue(
  value: unknown,
  formatTime: (time: Time) => string,
  /** Of the numbers of a vector */
  decimals = 3,
): string | undefined {
  if (value instanceof Uint8Array) {
    return `${value.length.toLocaleString("en")} bytes`;
  }
  if (isTypedArray(value) || Array.isArray(value)) {
    return typeof value[0] === "object"
      ? `${value.length} ${value.length === 1 ? "item" : "items"}`
      : formatValue(value, undefined);
  }
  if (!isRecord(value)) {
    return formatScalar(value);
  }
  const entries = Object.entries(value);
  const time = entries.length === 2 ? stampToTime(value) : undefined;
  if (time) {
    return isAbsoluteTime(time) ? formatTime(time) : formatDurationCompact(time);
  }
  const areNumbers =
    entries.length > 1 &&
    entries.length <= MAX_NUMBERS_ON_ONE_LINE &&
    entries.every(([key, item]) => key.length === 1 && typeof item === "number");
  // Four of them fit with two
  const shownDecimals = entries.length === MAX_NUMBERS_ON_ONE_LINE ? 2 : decimals;
  return areNumbers
    ? entries.map(([key, item]) => `${key} ${(item as number).toFixed(shownDecimals)}`).join("  ")
    : undefined;
}

/**
 * The first `limit` values of a message, one per line, and how many more there are. Of a list of
 * objects only the first one is shown.
 */
export function messageToPeekFields(
  message: unknown,
  { limit, formatTime }: { limit: number; formatTime: (time: Time) => string },
): { fields: PeekField[]; moreCount: number } {
  const fields: PeekField[] = [];
  let count = 0;
  const visit = (value: unknown, path: readonly string[]) => {
    // The message itself always lists its fields, also when they are only x, y and z
    const text = path.length > 0 ? formatPeekValue(value, formatTime) : undefined;
    if (text != undefined) {
      count++;
      if (fields.length < limit) {
        // The end of a long path tells its lines apart
        fields.push({ path: path.join("."), label: path.slice(-2).join("."), value: text });
      }
    }
    if (Array.isArray(value)) {
      if (isRecord(value[0])) {
        visit(value[0], [...path.slice(0, -1), `${path.at(-1) ?? ""}[0]`]);
      }
    } else if (text == undefined && isRecord(value)) {
      for (const [key, item] of Object.entries(value)) {
        visit(item, [...path, key]);
      }
    }
  };
  visit(message, []);
  return { fields, moreCount: count - fields.length };
}
