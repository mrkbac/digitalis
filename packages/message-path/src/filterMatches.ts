// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { applyModifier } from "./modifiers";
import {
  MessagePathFilter,
  MessagePathModifier,
  MessagePathName,
  MessagePathVariable,
} from "./types";

/** Whether a filter value is a `$variable`, which is filled in before matching */
export function isFilterVariable(value: MessagePathFilter["value"]): value is MessagePathVariable {
  // eslint-disable-next-line @digitalis/strict-equality
  return typeof value === "object" && value !== null;
}

/** The comparisons of `filter`: itself, or those it combines with `not`, `and` and `or` */
export function filterComparisons(filter: MessagePathFilter): MessagePathFilter[] {
  return filter.logic ? filter.logic.operands.flatMap(filterComparisons) : [filter];
}

/** The functions among the steps of a comparison, without the fields between them */
export function filterModifiers({ modifiers = [] }: MessagePathFilter): MessagePathModifier[] {
  return modifiers.filter((step) => step.type === "modifier");
}

/** `steps` as functions of a number or point; undefined if a field is read in between */
export function onlyModifiers(
  steps: readonly (MessagePathModifier | MessagePathName)[],
): readonly MessagePathModifier[] | undefined {
  return steps.every((step) => step.type === "modifier")
    ? (steps as readonly MessagePathModifier[])
    : undefined;
}

/** A copy of `filter` with each comparison replaced by `fn(comparison)` */
export function mapFilterComparisons(
  filter: MessagePathFilter,
  fn: (comparison: MessagePathFilter) => MessagePathFilter,
): MessagePathFilter {
  const { logic } = filter;
  return logic
    ? {
        ...filter,
        logic: { ...logic, operands: logic.operands.map((op) => mapFilterComparisons(op, fn)) },
      }
    : fn(filter);
}

type GetField = (object: object, name: string) => unknown;

const ownField: GetField = (object, name) => (object as Record<string, unknown>)[name];

/** The field at `path` in `value`, or undefined if it is missing */
function fieldAt(value: unknown, path: readonly string[], getField: GetField): unknown {
  let current = value;
  for (const name of path) {
    if (typeof current !== "object" || current == undefined) {
      return undefined;
    }
    current = getField(current, name);
  }
  return current;
}

/** The value `filter` compares: the field at its path, after its functions */
function comparedValue(
  { path, modifiers = [] }: MessagePathFilter,
  value: unknown,
  getField: GetField,
): unknown {
  let current = fieldAt(value, path, getField);
  for (const modifier of modifiers) {
    if (current == undefined) {
      return undefined;
    }
    current =
      modifier.type === "name"
        ? fieldAt(current, [modifier.name], getField)
        : applyModifier(current, modifier);
  }
  return current;
}

/** Whether `value` matches. Pass `messageField` for one that can be a message, to compare its points. */
export function filterMatches(
  filter: MessagePathFilter,
  value: unknown,
  getField = ownField,
): boolean {
  const { logic } = filter;
  if (logic) {
    const results = logic.operands.map((operand) =>
      // A bare field combined with `not`, `and` or `or` is true when set and not false, 0 or empty
      operand.logic == undefined && operand.operator == undefined
        ? Boolean(comparedValue(operand, value, getField))
        : filterMatches(operand, value, getField),
    );
    return logic.op === "not"
      ? results[0] !== true
      : logic.op === "and"
        ? results.every(Boolean)
        : results.some(Boolean);
  }
  if (isFilterVariable(filter.value)) {
    throw new Error("filterMatches only works on paths where global variables have been filled in");
  }
  // Unresolved enum names match nothing, see `resolveEnumFilter`
  // eslint-disable-next-line @digitalis/strict-equality
  if (filter.value === undefined || filter.isEnum === true) {
    return false;
  }
  const currentValue = comparedValue(filter, value, getField);
  // eslint-disable-next-line @digitalis/strict-equality
  if (filter.value === null) {
    return filter.operator === "=="
      ? currentValue == undefined
      : filter.operator === "!=" && currentValue != undefined;
  }

  // Test equality using non strict operators so we can be forgiving for comparing booleans with integers,
  // comparing numbers with strings, bigints with numbers, and so on.

  if (currentValue != undefined) {
    switch (filter.operator) {
      case "==":
        // eslint-disable-next-line @digitalis/strict-equality
        return currentValue == filter.value;
      case "!=":
        // eslint-disable-next-line @digitalis/strict-equality
        return currentValue != filter.value;
      case ">=":
        return currentValue >= filter.value;
      case "<=":
        return currentValue <= filter.value;
      case ">":
        return currentValue > filter.value;
      case "<":
        return currentValue < filter.value;
      default:
        return false;
    }
  }
  return false;
}
