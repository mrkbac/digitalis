// SPDX-License-Identifier: MPL-2.0

import { formatTime } from "@digitalis/suite-base/util/formatTime";
import { formatTimeRaw, isAbsoluteTime, stampToTime } from "@digitalis/suite-base/util/time";

import { formatNumber } from "../transforms/frameMeasurement";
import type { DetailRow } from "./types";

const MAX_DEPTH = 3;

/** Digits kept for each number in a row of several */
const VECTOR_DIGITS = 3;
const VECTOR_WIDTH = 8;

function vectorText(value: object): string | undefined {
  const names = Object.keys(value).join("");
  if (!["xy", "xyz", "xyzw", "rgb", "rgba"].includes(names)) {
    return undefined;
  }
  const numbers = Object.values(value) as unknown[];
  return numbers.every((number) => typeof number === "number")
    ? numbers
        .map((number) => formatNumber(number, VECTOR_DIGITS).padStart(VECTOR_WIDTH))
        .join("")
        .trimStart()
    : undefined;
}

function timeText(value: object, timezone: string | undefined): string | undefined {
  const time = Object.keys(value).length === 2 ? stampToTime(value) : undefined;
  if (!time || time.sec < 0 || time.nsec < 0) {
    return undefined;
  }
  if (time.sec === 0 && time.nsec === 0) {
    return ""; // not set
  }
  return isAbsoluteTime(time) ? formatTime(time, timezone) : `${formatTimeRaw(time)} s`;
}

/**
 * One row for each value of an object, for messages that are looked at in passing: positions and
 * times take one row, and of lists only the length is shown. Undefined values are left out, or with
 * `isLoading` listed as not read yet.
 */
export function detailRows(
  details: object | undefined,
  timezone: string | undefined,
  { isLoading = false }: { isLoading?: boolean } = {},
): DetailRow[] {
  const rows: DetailRow[] = [];
  const addAll = (object: object, prefix: string, depth: number) => {
    for (const [name, value] of Object.entries(object) as [string, unknown][]) {
      if (depth === 0 && name === "metadata" && Array.isArray(value)) {
        continue;
      }
      const key = prefix + name;
      if (typeof value === "number" || (value == undefined && isLoading)) {
        rows.push({ key, value: value ?? undefined });
      } else if (typeof value === "string" || typeof value === "boolean") {
        if (value !== "") {
          rows.push({ key, value: String(value) });
        }
      } else if (typeof value === "bigint") {
        rows.push({ key, value: value.toString() });
      } else if (Array.isArray(value) || ArrayBuffer.isView(value)) {
        const { length } = value as ArrayLike<unknown>;
        if (length > 0) {
          rows.push({ key, value: `[${length}]` });
        }
      } else if (value != undefined && typeof value === "object") {
        const text = timeText(value, timezone) ?? vectorText(value);
        if (text) {
          rows.push({ key, value: text });
        } else if (text == undefined && depth < MAX_DEPTH) {
          addAll(value, name === "header" ? "" : `${key}.`, depth + 1);
        }
      }
    }
  };
  const metadata = details && "metadata" in details ? details.metadata : undefined;
  if (Array.isArray(metadata)) {
    for (const entry of metadata) {
      if (entry != undefined && typeof entry === "object" && "key" in entry && "value" in entry) {
        rows.push({ key: String(entry.key), value: String(entry.value) });
      }
    }
  }
  if (details) {
    addAll(details, "", 0);
  }
  return rows;
}

/** The shortest text that still means the same float32, if the value is one */
function recordedText(value: number): string {
  for (let digits = 6; digits <= 9; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.fround(short) === value) {
      return String(short);
    }
  }
  return String(value);
}

/**
 * A number split at its decimal point, so that a column of them lines up there. Rounded to
 * millimeters (or what else it is) unless it would vanish, or as recorded if `isExact`.
 */
export function splitNumber(
  value: number,
  { isExact = false }: { isExact?: boolean } = {},
): { whole: string; fraction: string } {
  const isTiny = value !== 0 && Math.abs(value) < 0.001;
  let text: string;
  if (Number.isInteger(value) || !Number.isFinite(value)) {
    text = String(value);
  } else if (isExact) {
    text = recordedText(value);
  } else {
    text = isTiny ? value.toExponential(1) : formatNumber(value, 3);
  }
  const point = text.includes("e") ? -1 : text.indexOf(".");
  return point < 0
    ? { whole: text, fraction: "" }
    : { whole: text.slice(0, point), fraction: text.slice(point) };
}
