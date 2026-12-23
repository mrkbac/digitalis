// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  isFilterVariable,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathPart,
  MessagePath,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";

type SlicePart = number | { variableName: string; startLoc: number };

type Slice = {
  start: SlicePart;
  end: SlicePart;
};

/**
 * Return the string representation of the ros path
 */
export function stringifyMessagePath(path: Immutable<MessagePath>): string {
  const [first, ...rest] = path.messagePath;
  const after =
    rest.map(stringifyMessagePathPart).join("") +
    (path.unwrapFirst ? ".@unwrap" : "") +
    (path.modifier ? `.@${path.modifier}` : "") +
    (path.modifiersAfter ?? []).map(stringifyMessagePathPart).join("");
  const head =
    first?.type === "expression"
      ? // Modifiers after an expression apply to all of it: `(a - b).@abs`
        expressionToString(first.expression, after === "" ? 0 : PRIMARY)
      : first
        ? stringifyMessagePathPart(first)
        : "";
  return path.topicNameRepr + head + after;
}

function stringifyMessagePathPart(part: Immutable<MessagePathPart>): string {
  switch (part.type) {
    case "name":
      return `.${part.repr}`;
    case "filter":
      return filterToString(part);
    case "slice":
      return sliceToString(part);
    case "modifier":
      return `.@${part.repr}`;
    case "expression":
      return expressionToString(part.expression);
  }
  return "";
}

function sliceToString(slice: Immutable<Slice>): string {
  if (typeof slice.start === "number" && typeof slice.end === "number") {
    if (slice.start === slice.end) {
      return `[${slice.start}]`;
    }
    if (slice.start === 0) {
      return `[:${slice.end === Infinity ? "" : slice.end}]`;
    }
    return `[${slice.start === Infinity ? "" : slice.start}:${
      slice.end === Infinity ? "" : slice.end
    }]`;
  }

  const startStr = slicePartToString(slice.start);
  const endStr = slicePartToString(slice.end);
  if (startStr === endStr) {
    return `[${startStr}]`;
  }

  return `[${startStr}:${endStr}]`;
}

function slicePartToString(slicePart: Immutable<SlicePart>): string {
  if (typeof slicePart === "number") {
    if (slicePart === Infinity) {
      return "";
    }
    return String(slicePart);
  }

  return `$${slicePart.variableName}`;
}

function filterToString(filter: Immutable<MessagePathFilter>): string {
  if (filter.logic != undefined) {
    // From the operands, not `repr`: filled-in variables must change the string
    return `{${logicToString(filter)}}`;
  }
  if (isFilterVariable(filter.value)) {
    return `{${filter.repr}}`;
  }

  return `{${filter.path.join(".")}${filter.operator}${filterValueToString(filter.value)}}`;
}

/**
 * A filter value as the filter grammar reads it: numbers without exponents, strings in quotes
 * they don't contain (it has no escapes; a string with both kinds of quotes can't be written).
 */
function filterValueToString(value: Immutable<MessagePathFilter["value"]>): string {
  // A $variable not filled in
  if (typeof value === "object" && value != undefined) {
    return `$${value.variableName}`;
  }
  if (typeof value === "string") {
    return value.includes('"') ? `'${value}'` : `"${value}"`;
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      return BigInt(value).toString();
    }
    // Only fractions below 1e-6 have an exponent; NaN and Infinity have no literal
    const match = /^(-?)(\d)(?:\.(\d+))?e-(\d+)$/.exec(String(value));
    if (match) {
      const [, sign, lead, rest = "", exponent] = match;
      return `${sign}0.${"0".repeat(Number(exponent) - 1)}${lead}${rest}`;
    }
  }
  return String(value);
}

const PRECEDENCE = { or: 0, and: 1, not: 2 };

/**
 * A filter inside `not`, `and` or `or`, in parentheses where it binds looser than needed:
 * `minPrecedence` is that of the operator it is an operand of, one more on the right of `and` and
 * `or` (they group from the left).
 */
function logicToString(filter: Immutable<MessagePathFilter>, minPrecedence = 0): string {
  const { logic } = filter;
  if (logic == undefined) {
    return comparisonToString(filter);
  }
  const precedence = PRECEDENCE[logic.op];
  const text =
    logic.op === "not"
      ? `not ${logicToString(logic.operands[0]!, precedence)}`
      : `${logicToString(logic.operands[0]!, precedence)} ${logic.op} ${logicToString(logic.operands[1]!, precedence + 1)}`;
  return precedence < minPrecedence ? `(${text})` : text;
}

function comparisonToString(filter: Immutable<MessagePathFilter>): string {
  const field = filter.path.join(".");
  if (filter.operator == undefined) {
    return field; // a bare field, a truth test
  }
  const { value } = filter;
  const valueText =
    filter.isEnum === true && typeof value === "string" ? value : filterValueToString(value);
  return `${field}${filter.operator}${valueText}`;
}

// How tightly expression operators bind, as in the expression grammar
const EXPRESSION_PRECEDENCE: Record<string, number> = {
  or: 0,
  and: 1,
  not: 2,
  "==": 3,
  "!=": 3,
  "<": 3,
  "<=": 3,
  ">": 3,
  ">=": 3,
  "+": 4,
  "-": 4,
  "*": 5,
  "/": 5,
  "%": 5,
  unary: 6,
  "**": 7,
};
const COMPARISON = 3;
const UNARY = 6;
const PRIMARY = 8;

/**
 * An expression from its parsed tree, not `repr`, so filled-in variables change the string; in
 * parentheses where it binds looser than `minPrecedence`.
 */
function expressionToString(
  expression: Immutable<MessagePathExpression>,
  minPrecedence = 0,
): string {
  let precedence = PRIMARY;
  let text: string;
  switch (expression.kind) {
    case "literal": {
      const { value } = expression;
      if (typeof value === "number") {
        // Keep a number a float: `2` would read back as an exact integer. NaN, Infinity and an
        // unset variable (undefined) have no literal.
        const digits = String(Math.abs(value));
        text = /^\d+$/.test(digits) ? `${digits}.0` : digits;
        if (value < 0) {
          text = `-${text}`;
          precedence = UNARY;
        }
      } else {
        text = typeof value === "string" ? JSON.stringify(value)! : String(value);
      }
      break;
    }
    case "variable":
      text = `$${expression.variableName}`;
      break;
    case "path":
      text =
        expression.topicNameRepr + expression.messagePath.map(stringifyMessagePathPart).join("");
      break;
    case "unary":
      precedence = expression.op === "not" ? EXPRESSION_PRECEDENCE.not! : UNARY;
      // A space keeps `- /a.x` from reading as the topic `-/a`
      text = `${expression.op} ${expressionToString(expression.operand, precedence)}`;
      break;
    case "binary": {
      precedence = EXPRESSION_PRECEDENCE[expression.op]!;
      // Comparisons take sums on both sides, `**` a primary on the left and groups from the right;
      // the others group from the left.
      const [left, right] =
        precedence === COMPARISON
          ? [COMPARISON + 1, COMPARISON + 1]
          : expression.op === "**"
            ? [PRIMARY, UNARY]
            : [precedence, precedence + 1];
      text = `${expressionToString(expression.left, left)} ${expression.op} ${expressionToString(expression.right, right)}`;
      break;
    }
    case "modified":
      text = `(${expressionToString(expression.expression)})${expression.modifiers.map(stringifyMessagePathPart).join("")}`;
      break;
  }
  return precedence < minPrecedence ? `(${text})` : text;
}
