// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  isFilterVariable,
  mapExpression,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathModifierArg,
  MessagePathPart,
  MessagePath,
  quoteFieldNameIfNeeded,
} from "@digitalis/message-path";

type SlicePart = number | { variableName: string; startLoc: number };

type Slice = {
  start: SlicePart;
  end: SlicePart;
};

/** The same for paths with the same variables and transforms filled in */
export function filledInPathKey(path: MessagePath): string {
  const version = path.frameTargets?.[0]?.version;
  return stringifyMessagePath(path) + (version != undefined ? `#${version}` : "");
}

/**
 * Return the string representation of the ros path
 */
export function stringifyMessagePath(path: MessagePath): string {
  const { mathAfter } = path;
  const text = stringifyWithoutMath(path);
  return mathAfter
    ? expressionToString(
        mapExpression(mathAfter, (node) =>
          node.kind === "path" ? { ...node, topicName: text, topicNameRepr: text } : node,
        ),
      )
    : text;
}

function stringifyWithoutMath(path: MessagePath): string {
  const [first, ...rest] = path.messagePath;
  const after =
    rest.map(stringifyMessagePathPart).join("") +
    (path.unwrapFirst ? ".unwrap()" : "") +
    (path.modifier ? `.${path.modifier}()` : "") +
    (path.modifiersAfter ?? []).map(stringifyMessagePathPart).join("");
  if (first?.type !== "expression") {
    return path.topicNameRepr + (first ? stringifyMessagePathPart(first) : "") + after;
  }
  // Functions after an expression apply to all of it: `(a - b).abs()`. `2.abs()` is no number.
  const isNumber = first.expression.kind === "literal";
  return (
    expressionToString(first.expression, after === "" ? 0 : isNumber ? GROUP : PRIMARY) + after
  );
}

/** What `part` is written as after a value, like `.x` or `.abs()` */
export function stringifyMessagePathPart(part: MessagePathPart): string {
  switch (part.type) {
    case "name":
      return `.${part.repr}`;
    case "filter":
      return filterToString(part);
    case "slice":
      return sliceToString(part);
    case "modifier":
      return modifierToString(part);
    case "expression":
      return expressionToString(part.expression);
  }
  return "";
}

function modifierToString({ name, args, repr, isCall }: MessagePathModifier): string {
  // Filled-in variables must change the string, else it stays as written
  const text = repr.includes("$") ? `${name}(${args.map(argToString).join(", ")})` : repr;
  return (isCall ? "." : ".@") + text;
}

function argToString(arg: MessagePathModifierArg): string {
  if (typeof arg === "number") {
    return String(arg);
  }
  if ("variableName" in arg) {
    return `$${arg.variableName}`;
  }
  if ("text" in arg) {
    return JSON.stringify(arg.text) ?? "";
  }
  if ("value" in arg) {
    return JSON.stringify(arg.value) ?? "";
  }
  return "topicName" in arg ? [arg.topicName, ...arg.path].join(".") : arg.join(".");
}

function sliceToString(slice: Slice): string {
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

function slicePartToString(slicePart: SlicePart): string {
  if (typeof slicePart === "number") {
    if (slicePart === Infinity) {
      return "";
    }
    return String(slicePart);
  }

  return `$${slicePart.variableName}`;
}

function filterToString(filter: MessagePathFilter): string {
  if (filter.expression) {
    return `{${expressionToString(filter.expression)}}`;
  }
  // From its values, not `repr`: filled-in variables must change the string
  return isFilterVariable(filter.value) ? `{${filter.repr}}` : `{${logicToString(filter)}}`;
}

/** `value` as written in a filter, or undefined if a filter can't hold it */
export function filterLiteral(value: unknown): string | undefined {
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "number":
      return Number.isInteger(value)
        ? BigInt(value).toString()
        : Number.isFinite(value)
          ? String(value)
          : undefined;
    case "bigint":
    case "boolean":
      return String(value);
    default:
      // eslint-disable-next-line @digitalis/strict-equality
      return value === null ? "null" : undefined;
  }
}

const PRECEDENCE = { or: 0, and: 1, not: 2 };

/**
 * A filter inside `not`, `and` or `or`, in parentheses where it binds looser than needed:
 * `minPrecedence` is that of the operator it is an operand of, one more on the right of `and` and
 * `or` (they group from the left).
 */
function logicToString(filter: MessagePathFilter, minPrecedence = 0): string {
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

/** Words that are no field without quotes */
const KEYWORDS = /^(?:true|false|null|and|or|not)$/i;

/** The fields and functions a filter compares; only the first one has no `.`, unless it is a call */
function fieldToString({ path, modifiers = [] }: MessagePathFilter): string {
  const names = path.map((name) =>
    path.length === 1 && KEYWORDS.test(name) ? `\`${name}\`` : quoteFieldNameIfNeeded(name),
  );
  const steps = modifiers.map(stringifyMessagePathPart).join("");
  return names.length > 0 ? names.join(".") + steps : relative(steps);
}

/** `.x` as `x` and `.@norm` as `@norm`, but `.norm()` as it is */
function relative(steps: string): string {
  return /^\.[\w-]+\(/.test(steps) ? steps : steps.replace(/^\./, "");
}

function comparisonToString(filter: MessagePathFilter): string {
  const field = fieldToString(filter);
  if (filter.operator == undefined) {
    return field; // a bare field, a truth test
  }
  const { value } = filter;
  const valueText = isFilterVariable(value)
    ? `$${value.variableName}`
    : filter.isEnum === true
      ? String(value)
      : (filterLiteral(value) ?? String(value));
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
/** Always in parentheses */
const GROUP = 9;

/**
 * An expression from its parsed tree, not `repr`, so filled-in variables change the string; in
 * parentheses where it binds looser than `minPrecedence`.
 */
function expressionToString(expression: MessagePathExpression, minPrecedence = 0): string {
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
    case "path": {
      const parts = expression.messagePath.map(stringifyMessagePathPart).join("");
      // In a filter, a path starts with a field or function
      text = expression.topicName === "" ? relative(parts) : expression.topicNameRepr + parts;
      break;
    }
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
    case "call":
      text = `${expression.name}(${listToString(expression.args)})`;
      break;
    case "array":
      text = `[${listToString(expression.items)}]`;
      break;
  }
  return precedence < minPrecedence ? `(${text})` : text;
}

const listToString = (items: readonly MessagePathExpression[]): string =>
  items.map((item) => expressionToString(item)).join(", ");
