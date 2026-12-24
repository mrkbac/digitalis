// SPDX-License-Identifier: MPL-2.0

const RANGE_KEYS = new Set(["loc", "topicLoc", "modifierLoc"]);

/** A parsed path without its source ranges, for tests about what was parsed and not where. */
export function withoutRanges<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(withoutRanges) as T;
  }
  if (typeof value !== "object" || value == undefined) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !RANGE_KEYS.has(key))
      .map(([key, child]) => [key, withoutRanges(child)]),
  ) as T;
}
