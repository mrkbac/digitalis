// SPDX-License-Identifier: MPL-2.0

export function isArrayLike(value: unknown): value is ArrayLike<unknown> {
  return Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
}

export function toNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return value;
  }
  return typeof value === "bigint" ? Number(value) : undefined;
}
