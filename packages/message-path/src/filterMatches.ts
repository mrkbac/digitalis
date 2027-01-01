// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { applyModifier } from "./modifiers";
import {
  MessagePathFilter,
  MessagePathModifier,
  MessagePathStep,
  MessagePathVariable,
} from "./types";
import { toNumber } from "./values";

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

/** `steps` as functions of a number or point; undefined if there is something else in between */
export function onlyModifiers(
  steps: readonly MessagePathStep[],
): readonly MessagePathModifier[] | undefined {
  return steps.every((step) => step.type === "modifier") ? steps : undefined;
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

export type GetField = (object: object, name: string) => unknown;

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
export function comparedValue(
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

/** Whether `filter` is a field alone, like `{on}`: true when set and not false, 0 or empty */
export function isBareField({
  path,
  modifiers,
  logic,
  operator,
  expression,
}: MessagePathFilter): boolean {
  return (
    !logic && !expression && operator == undefined && (path.length > 0 || modifiers != undefined)
  );
}

/** `and` or `or`: one side can decide without the other, which is undefined if not known */
export function combineTruths(
  op: "and" | "or",
  truths: readonly (boolean | undefined)[],
): boolean | undefined {
  const deciding = op === "or";
  return truths.includes(deciding) ? deciding : truths.includes(undefined) ? undefined : !deciding;
}

/**
 * Whether a filter of comparisons alone, without an expression, is true for `value`. Undefined if
 * something is missing to tell, which `not` leaves as it is.
 */
export function comparisonsTruth(
  filter: MessagePathFilter,
  value: unknown,
  getField: GetField = ownField,
): boolean | undefined {
  const { logic } = filter;
  if (logic) {
    const truths = logic.operands.map((operand) => comparisonsTruth(operand, value, getField));
    if (logic.op !== "not") {
      return combineTruths(logic.op, truths);
    }
    return truths[0] == undefined ? undefined : !truths[0];
  }
  if (isBareField(filter)) {
    const field = comparedValue(filter, value, getField);
    return field == undefined ? undefined : Boolean(field);
  }
  if (isFilterVariable(filter.value)) {
    throw new Error("filterMatches only works on paths where global variables have been filled in");
  }
  // Unresolved enum names match nothing, see `resolveEnumFilter`
  // eslint-disable-next-line @digitalis/strict-equality
  if (filter.value === undefined || filter.isEnum === true || filter.operator == undefined) {
    return undefined;
  }
  const currentValue = comparedValue(filter, value, getField);
  // eslint-disable-next-line @digitalis/strict-equality
  if (filter.value === null) {
    return nullTruth(filter.operator, currentValue);
  }
  return currentValue == undefined
    ? undefined
    : compareValues(filter.operator, currentValue, filter.value);
}

/** Whether `value` is missing (`== null`) or present (`!= null`); nothing else compares with null */
export function nullTruth(op: string, value: unknown): boolean | undefined {
  return op === "==" ? value == undefined : op === "!=" ? value != undefined : undefined;
}

/** A boolean, or a number that is true when not 0; anything else has no truth value */
export function truth(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  const x = toNumber(value);
  return x == undefined ? undefined : x !== 0 && !Number.isNaN(x);
}

/** Comparisons need two numbers, two strings or two booleans; ordering not booleans. */
export function compareValues(op: string, a: unknown, b: unknown): boolean | undefined {
  const x = toNumber(a);
  const y = toNumber(b);
  let order: number;
  if (x != undefined && y != undefined) {
    if (Number.isNaN(x) || Number.isNaN(y)) {
      return op === "!=";
    }
    // Relational operators compare a bigint and a number exactly, without rounding the bigint
    const p = a as number | bigint;
    const q = b as number | bigint;
    order = p < q ? -1 : p > q ? 1 : 0;
  } else if (typeof a === "string" && typeof b === "string") {
    order = a < b ? -1 : a > b ? 1 : 0;
  } else if (typeof a === "boolean" && typeof b === "boolean") {
    if (op !== "==" && op !== "!=") {
      return undefined;
    }
    order = a === b ? 0 : 1;
  } else {
    return undefined;
  }
  switch (op) {
    case "==":
      return order === 0;
    case "!=":
      return order !== 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
  }
  return undefined;
}
