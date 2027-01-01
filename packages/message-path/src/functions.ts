// SPDX-License-Identifier: MPL-2.0

import { isArrayLike, toNumber } from "./values";

/** An exact integer or a float */
type Numeric = number | bigint;

const MIN_INT = -(2n ** 63n);
const MAX_INT = 2n ** 64n - 1n;

const isNumeric = (value: unknown): value is Numeric =>
  typeof value === "number" || typeof value === "bigint";

/** The numbers of an array; undefined if something else is among them */
export function numbersOf(value: unknown): ArrayLike<Numeric> | undefined {
  if (!isArrayLike(value)) {
    return undefined;
  }
  if (ArrayBuffer.isView(value)) {
    return value as unknown as ArrayLike<Numeric>;
  }
  // An ArrayLike has no iterator
  // eslint-disable-next-line @typescript-eslint/prefer-for-of
  for (let i = 0; i < value.length; i++) {
    if (!isNumeric(value[i])) {
      return undefined;
    }
  }
  return value as ArrayLike<Numeric>;
}

/** Exact for two integers of 64 bits, else with floats */
function combine(a: Numeric, b: Numeric, sign: 1 | -1): Numeric {
  if (typeof a === "bigint" && typeof b === "bigint") {
    return sign === 1 ? a + b : a - b;
  }
  return Number(a) + sign * Number(b);
}

/** Whether an array holds 64-bit integers, which lose digits as floats, maybe next to floats */
export function hasBigInts(values: ArrayLike<Numeric>): boolean {
  return Array.isArray(values)
    ? values.some((value) => typeof value === "bigint")
    : typeof values[0] === "bigint";
}

export function sumOfBigInts(values: ArrayLike<Numeric>): Numeric {
  let sum: Numeric = 0n;
  // An ArrayLike has no iterator
  // eslint-disable-next-line @typescript-eslint/prefer-for-of
  for (let i = 0; i < values.length; i++) {
    sum = combine(sum, values[i]!, 1);
  }
  return sum;
}

/** The smallest (`sign` 1) or largest (-1) number, and its index; NaN wins */
export function extremum(
  values: ArrayLike<Numeric>,
  sign: 1 | -1,
): { value: Numeric; index: number } | undefined {
  let index = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    if (Number.isNaN(value)) {
      return { value, index: i };
    }
    if (sign === 1 ? value < values[index]! : value > values[index]!) {
      index = i;
    }
  }
  return values.length > 0 ? { value: values[index]!, index } : undefined;
}

function argExtremum(value: unknown, sign: 1 | -1): number | undefined {
  const values = numbersOf(value);
  const found = values && extremum(values, sign);
  return found && !Number.isNaN(found.value) ? found.index : undefined;
}

export const argmin = (value: unknown): number | undefined => argExtremum(value, 1);
export const argmax = (value: unknown): number | undefined => argExtremum(value, -1);

export function diff(value: unknown): Numeric[] | undefined {
  const values = numbersOf(value);
  return (
    values &&
    Array.from({ length: Math.max(0, values.length - 1) }, (_, i) =>
      combine(values[i + 1]!, values[i]!, -1),
    )
  );
}

export function cumsum(value: unknown): Numeric[] | undefined {
  const values = numbersOf(value);
  let sum: Numeric | undefined;
  return (
    values &&
    Array.from({ length: values.length }, (_, i) => {
      sum = sum == undefined ? values[i]! : combine(sum, values[i]!, 1);
      return sum;
    })
  );
}

/** One slope per element: centered inside, one-sided at the ends */
export function gradient(value: unknown, spacing: unknown = 1): number[] | undefined {
  const values = numbersOf(value);
  if (!values || values.length < 2) {
    return undefined;
  }
  const last = values.length - 1;
  const step = toNumber(spacing);
  const places = step == undefined ? numbersOf(spacing) : undefined;
  if (step != undefined ? !(step > 0 && step < Infinity) : places?.length !== values.length) {
    return undefined;
  }
  const rise = (a: Numeric, b: Numeric) => Number(combine(a, b, -1));
  if (places) {
    const direction = Math.sign(rise(places[1]!, places[0]!));
    for (let i = 0; i <= last; i++) {
      const isForward = i === 0 || Math.sign(rise(places[i]!, places[i - 1]!)) === direction;
      if (direction === 0 || !isForward || !Number.isFinite(Number(places[i]!))) {
        return undefined;
      }
    }
  }
  return Array.from({ length: values.length }, (_, i) => {
    const [from, to] = [Math.max(0, i - 1), Math.min(last, i + 1)];
    const run = places ? rise(places[to]!, places[from]!) : (to - from) * step!;
    return rise(values[to]!, values[from]!) / run;
  });
}

const INTEGER = /^([+-]?)(\d+|0x[\da-f]+|0o[0-7]+|0b[01]+)$/i;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const INFINITE = /^([+-]?)inf(?:inity)?$/i;

export function toInt(value: unknown): bigint | undefined {
  switch (typeof value) {
    case "boolean":
      return value ? 1n : 0n;
    case "number":
      return Number.isFinite(value) ? inRange(BigInt(Math.trunc(value))) : undefined;
    case "bigint":
      return inRange(value);
    case "string": {
      const [, sign, digits] = INTEGER.exec(value.trim()) ?? [];
      return digits == undefined
        ? undefined
        : inRange(sign === "-" ? -BigInt(digits) : BigInt(digits));
    }
    default:
      return undefined;
  }
}

const inRange = (value: bigint) => (value >= MIN_INT && value <= MAX_INT ? value : undefined);

export function toFloat(value: unknown): number | undefined {
  switch (typeof value) {
    case "boolean":
    case "number":
    case "bigint":
      return Number(value);
    case "string": {
      const text = value.trim();
      const infinite = INFINITE.exec(text);
      if (infinite) {
        return infinite[1] === "-" ? -Infinity : Infinity;
      }
      if (/^nan$/i.test(text)) {
        return NaN;
      }
      const number = DECIMAL.test(text) ? Number(text) : Infinity;
      return Number.isFinite(number) ? number : undefined;
    }
    default:
      return undefined;
  }
}

export function toText(value: unknown): string | undefined {
  // eslint-disable-next-line @digitalis/strict-equality
  if (value === null) {
    return "";
  }
  return typeof value === "string" || typeof value === "boolean" || isNumeric(value)
    ? String(value)
    : undefined;
}

export function toBool(value: unknown): boolean | undefined {
  switch (typeof value) {
    case "boolean":
      return value;
    case "number":
    case "bigint":
      return Number(value) === 0 ? false : Number(value) === 1 ? true : undefined;
    case "string": {
      const text = value.trim().toLowerCase();
      return text === "true" || text === "1"
        ? true
        : text === "false" || text === "0"
          ? false
          : undefined;
    }
    default:
      return undefined;
  }
}

/** Number of elements, or of characters (code points) in a text */
export function lengthOf(value: unknown): number | undefined {
  if (typeof value !== "string") {
    return isArrayLike(value) ? value.length : undefined;
  }
  // Code points, not UTF-16 units
  return Array.from(value).length;
}

/** Whether a text has `searched` in it, or a list has it as an element */
export function contains(value: unknown, searched: unknown): boolean | undefined {
  if (typeof value === "string") {
    return typeof searched === "string" ? value.includes(searched) : undefined;
  }
  if (!isArrayLike(value) || searched == undefined || typeof searched === "object") {
    return undefined;
  }
  const isNumber = isNumeric(searched);
  let fits = value.length === 0;
  // An ArrayLike has no iterator
  // eslint-disable-next-line @typescript-eslint/prefer-for-of
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (isNumber ? isNumeric(item) : typeof item === typeof searched) {
      // A 64-bit integer and a float are compared by value
      // eslint-disable-next-line @digitalis/strict-equality
      if (item == searched) {
        return true;
      }
      fits = true;
    }
  }
  return fits ? false : undefined;
}

/** `atan2(y, x)`, `hypot(x, y)` and so on, of single values */
export const SEVERAL_VALUES: Record<string, (args: readonly unknown[]) => unknown> = {
  atan2: (args) => ofNumbers(args, 2, 2, (y, x) => Math.atan2(y, x)),
  hypot: (args) => ofNumbers(args, 2, 3, Math.hypot),
  concat: (args) =>
    args.length >= 2 && args.every((arg) => typeof arg === "string") ? args.join("") : undefined,
};

function ofNumbers(
  args: readonly unknown[],
  min: number,
  max: number,
  fn: (...numbers: number[]) => number,
): number | undefined {
  const numbers = args.map(toNumber).filter((arg) => arg != undefined);
  return numbers.length === args.length && args.length >= min && args.length <= max
    ? fn(...numbers)
    : undefined;
}
