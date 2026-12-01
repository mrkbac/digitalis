// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  PathSampleColumns,
  SampleValue,
} from "@lichtblick/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { grey } from "@lichtblick/suite-base/util/toolsColorScheme";

import { createLabel, getColor, isValidValue } from "./messagesToDataset";
import { ArrayExpansion, ValidQueriedDataValue } from "./types";

/** Past this many elements or values, the rest get no row. */
export const MAX_ARRAY_ROWS = 32;

/** A row's key: the element index (byIndex) or the value (byValue). */
export type ArrayRowKey = number | ValidQueriedDataValue;

export type ArrayRow = { key: ArrayRowKey; label: string; color: string };

/** Picks a row's state out of a sample of the whole array. */
export type SelectRow = (sample: SampleValue) => SampleValue;

/** Drawn as a gap: the element or value is not in the array. */
const ABSENT: SampleValue = { count: 1, value: null, constantName: undefined };

/** The matches of a sample, or undefined when only their number is known. */
function itemsOf(sample: SampleValue): readonly SampleValue[] | undefined {
  if (sample.count === 0) {
    return [];
  }
  return sample.count === 1 ? [sample] : sample.items;
}

/** Rows for `mode`, from every array in `blocks`: elements in order, or values like step lanes. */
export function collectArrayRows(
  blocks: readonly (PathSampleColumns | undefined)[],
  mode: ArrayExpansion,
): ArrayRow[] {
  let length = 0;
  const values = new Map<ValidQueriedDataValue, string | undefined>();
  for (const samples of blocks) {
    for (let i = 0; i < (samples?.size() ?? 0); i++) {
      if (i > 0 && samples!.sameValue(i - 1, i)) {
        continue;
      }
      const items = itemsOf(samples!.sampleValue(i)) ?? [];
      length = Math.max(length, items.length);
      if (mode === "byValue") {
        for (const { value, constantName } of items) {
          if (isValidValue(value) && !values.has(value)) {
            values.set(value, constantName);
          }
        }
      }
    }
  }
  if (mode === "byIndex") {
    return Array.from({ length: Math.min(length, MAX_ARRAY_ROWS) }, (_, index) => ({
      key: index,
      label: `[${index}]`,
      color: grey,
    }));
  }
  let entries = [...values];
  // Top to bottom by value (enums in declaration order), unless any is a string: then first seen.
  if (!entries.some(([value]) => typeof value === "string")) {
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }
  // ponytail: a stream of distinct values (e.g. floats) keeps only its first rows.
  entries = entries.slice(0, MAX_ARRAY_ROWS);
  return entries.map(([value, constantName]) => ({
    key: value,
    label: createLabel(constantName, value),
    color: getColor(value),
  }));
}

/** The state of row `key`: the element itself, or the value while the array holds it. */
export function makeSelectRow(mode: ArrayExpansion, key: ArrayRowKey): SelectRow {
  if (mode === "byIndex") {
    return (sample) => {
      const items = itemsOf(sample);
      return items ? (items[key as number] ?? ABSENT) : sample;
    };
  }
  return (sample) => {
    const items = itemsOf(sample);
    return items ? (items.find((item) => item.value === key) ?? ABSENT) : sample;
  };
}
