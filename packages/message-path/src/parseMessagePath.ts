// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { filterComparisons, isFilterVariable } from "./filterMatches";
import { isArrayReducer, STREAM_MODIFIERS } from "./modifiers";
import { parsePath } from "./parser";
import {
  MessagePath,
  MessagePathBinaryOperator,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathPart,
  MessagePathProblem,
  MessagePathVariable,
  SourceRange,
} from "./types";

function quoteIfNeeded(name: string, pattern: RegExp): string {
  return pattern.test(name) ? name : `\`${name.replaceAll("`", "``")}\``;
}

/** Wrap a topic name in backticks if it has special characters or would read as a number or word */
export const quoteTopicNameIfNeeded = (name: string): string =>
  quoteIfNeeded(
    name,
    /^(?!-)(?!(?:true|false|null|and|or|not)$)(?!\d[\d_]*(?:e-?\d[\d_]*)?$)(?!0[xob][\da-f_]+$)[a-zA-Z0-9_/-]+$/i,
  );

/** Wrap a field name in backticks if it has special characters */
export const quoteFieldNameIfNeeded = (name: string): string =>
  quoteIfNeeded(name, /^(?!-)[a-zA-Z0-9_-]+$/);

function isStreamModifier(part: MessagePathPart): boolean {
  return part.type === "modifier" && part.args.length === 0 && STREAM_MODIFIERS.includes(part.name);
}

// Caches invalid paths (undefined) too, so they aren't re-parsed on every call. Bounded: typing in
// a path input parses every prefix, and a session can see many paths.
const CACHE_LIMIT = 5000;
const CacheMessagePath = new Map<string, MessagePath | undefined>();

const parseMessagePath = (path: string): MessagePath | undefined => {
  if (CacheMessagePath.has(path)) {
    return CacheMessagePath.get(path);
  }
  const result = parseUncached(path);
  CacheMessagePath.set(path, result);
  if (CacheMessagePath.size > CACHE_LIMIT) {
    // ponytail: drops the oldest entry, not the least recently used; fine for typing and panels
    CacheMessagePath.delete(CacheMessagePath.keys().next().value!);
  }
  return result;
};

/** Each node of an expression, parents before children, in reading order */
export function* expressionNodes(
  expression: MessagePathExpression,
): Generator<MessagePathExpression> {
  yield expression;
  switch (expression.kind) {
    case "unary":
      yield* expressionNodes(expression.operand);
      break;
    case "binary":
      yield* expressionNodes(expression.left);
      yield* expressionNodes(expression.right);
      break;
    case "modified":
      yield* expressionNodes(expression.expression);
      break;
    case "call":
      for (const arg of expression.args) {
        yield* expressionNodes(arg);
      }
      break;
    case "array":
      for (const item of expression.items) {
        yield* expressionNodes(item);
      }
      break;
    case "path":
    case "literal":
    case "variable":
      break;
  }
}

/** The parts of a path, or what follows a group */
const stepsOf = (node: MessagePathExpression): readonly MessagePathPart[] =>
  node.kind === "path" ? node.messagePath : node.kind === "modified" ? node.modifiers : [];

/** Each path read by an expression, in reading order */
export function* expressionPaths(
  expression: MessagePathExpression,
): Generator<Extract<MessagePathExpression, { kind: "path" }>> {
  for (const node of expressionNodes(expression)) {
    if (node.kind === "path") {
      yield node;
    }
  }
}

/** The parts of each path an expression reads and the modifiers of its groups, in reading order */
export function expressionParts(expression: MessagePathExpression): MessagePathPart[] {
  return [...expressionNodes(expression)].flatMap(stepsOf);
}

/** All parts of `path`, with those inside an expression instead of the expression itself */
export function flatParts(
  path: Pick<MessagePath, "messagePath" | "modifiersAfter" | "mathAfter">,
): MessagePathPart[] {
  return [
    ...[...path.messagePath, ...(path.modifiersAfter ?? [])].flatMap((part) =>
      part.type === "expression" ? expressionParts(part.expression) : [part],
    ),
    ...(path.mathAfter ? expressionParts(path.mathAfter) : []),
  ];
}

/** Whether `expression` gives true or false */
export function isCondition(expression: MessagePathExpression): boolean {
  return (
    (expression.kind === "binary" && !ARITHMETIC_OPERATORS.has(expression.op)) ||
    (expression.kind === "unary" && expression.op === "not") ||
    (expression.kind === "modified" &&
      expression.modifiers.length === 0 &&
      isCondition(expression.expression)) ||
    (expression.kind === "literal" && typeof expression.value === "boolean")
  );
}

/** Whether a filter can be `expression`: a condition, or a function that is a truth test alone */
export function isTest(expression: MessagePathExpression): boolean {
  return (
    isCondition(expression) ||
    expression.kind === "call" ||
    expression.kind === "path" ||
    (expression.kind === "modified" &&
      (expression.modifiers.length > 0 || isTest(expression.expression)))
  );
}

const ARITHMETIC_OPERATORS: ReadonlySet<MessagePathBinaryOperator> = new Set([
  "+",
  "-",
  "*",
  "/",
  "%",
  "**",
]);

/** The global variables an expression reads */
function* expressionVariables(expression: MessagePathExpression): Generator<MessagePathVariable> {
  for (const node of expressionNodes(expression)) {
    if (node.kind === "variable") {
      yield node;
    } else {
      yield* partVariables(stepsOf(node));
    }
  }
}

/** The global variables that `parts` of a path read, in reading order */
export function* partVariables(parts: readonly MessagePathPart[]): Generator<MessagePathVariable> {
  for (const part of parts) {
    switch (part.type) {
      case "expression":
        yield* expressionVariables(part.expression);
        break;
      case "filter":
        if (part.expression) {
          yield* expressionVariables(part.expression);
          break;
        }
        for (const { value, valueLoc, modifiers = [] } of filterComparisons(part)) {
          yield* partVariables(modifiers);
          if (isFilterVariable(value)) {
            yield { variableName: value.variableName, startLoc: valueLoc };
          }
        }
        break;
      case "slice":
        yield* [part.start, part.end].filter((bound) => typeof bound === "object");
        break;
      case "modifier":
        yield* part.args.filter((arg) => typeof arg === "object" && "variableName" in arg);
        break;
      case "name":
        break;
    }
  }
}

/** The global variables that `path` reads, in reading order */
export function* pathVariables(
  path: Pick<MessagePath, "messagePath" | "modifiersAfter" | "mathAfter">,
): Generator<MessagePathVariable> {
  yield* partVariables([...path.messagePath, ...(path.modifiersAfter ?? [])]);
  if (path.mathAfter) {
    yield* expressionVariables(path.mathAfter);
  }
}

/** Whether `path` reads global variables, which must be filled in before it is evaluated */
export function hasVariables(path: Parameters<typeof pathVariables>[0]): boolean {
  return pathVariables(path).next().done !== true;
}

/**
 * A filter of comparisons as an expression. `{x>y}` compares with a constant or a field `y`; as an
 * expression, with the field.
 */
export function filterToExpression(filter: MessagePathFilter): MessagePathExpression {
  if (filter.expression) {
    return filter.expression;
  }
  const { logic, path, modifiers = [], nameLoc, operator, value, valueLoc } = filter;
  if (logic) {
    const [left, right] = logic.operands.map(filterToExpression);
    return logic.op === "not"
      ? { kind: "unary", op: "not", operand: left! }
      : { kind: "binary", op: logic.op, left: left!, right: right! };
  }
  let start = nameLoc;
  const fieldPath = (names: readonly string[], rest: readonly MessagePathPart[] = []) => ({
    kind: "path" as const,
    topicName: "",
    topicNameRepr: "",
    messagePath: [
      ...names.map((name): MessagePathPart => {
        const loc = { start, end: start + name.length };
        start = loc.end + 1;
        return { type: "name", name, repr: name, loc };
      }),
      ...rest,
    ],
  });
  const left = fieldPath(path, modifiers);
  if (operator == undefined) {
    return left;
  }
  start = valueLoc;
  const right: MessagePathExpression = isFilterVariable(value)
    ? { kind: "variable", ...value }
    : filter.isEnum === true
      ? fieldPath([String(value)])
      : { kind: "literal", value };
  return { kind: "binary", op: operator, left, right };
}

/** The filter for what `expression` says, at the place of `filter` */
export function filterOfExpression(
  expression: MessagePathExpression,
  { nameLoc, repr, loc }: Pick<MessagePathFilter, "nameLoc" | "repr" | "loc">,
): MessagePathFilter {
  return { type: "filter", path: [], expression, nameLoc, valueLoc: nameLoc, repr, loc };
}

/** A copy of `expression` with each node replaced by `fn(node)`, operands before their operators */
export function mapExpression(
  expression: MessagePathExpression,
  fn: (node: MessagePathExpression) => MessagePathExpression,
): MessagePathExpression {
  switch (expression.kind) {
    case "unary":
      return fn({ ...expression, operand: mapExpression(expression.operand, fn) });
    case "binary":
      return fn({
        ...expression,
        left: mapExpression(expression.left, fn),
        right: mapExpression(expression.right, fn),
      });
    case "modified":
      return fn({ ...expression, expression: mapExpression(expression.expression, fn) });
    case "call":
      return fn({ ...expression, args: expression.args.map((arg) => mapExpression(arg, fn)) });
    case "array":
      return fn({ ...expression, items: expression.items.map((item) => mapExpression(item, fn)) });
    case "path":
    case "literal":
    case "variable":
      return fn(expression);
  }
}

/** `expression` with `fn` applied to the filters in its paths, like `{x>1}` in `points[:]{x>1}.t` */
export function mapPathFilters(
  expression: MessagePathExpression,
  fn: (filter: MessagePathFilter) => MessagePathFilter,
): MessagePathExpression {
  return mapExpression(expression, (node) =>
    node.kind === "path"
      ? {
          ...node,
          messagePath: node.messagePath.map((part) => (part.type === "filter" ? fn(part) : part)),
        }
      : node,
  );
}

/** Where a path was read: from its topic to its last part. */
export function pathRange(path: {
  topicLoc?: SourceRange;
  messagePath: readonly MessagePathPart[];
}): SourceRange | undefined {
  const start = path.topicLoc;
  return start && { start: start.start, end: (path.messagePath.at(-1)?.loc ?? start).end };
}

/** A bare word compared with a value, like `/a.mode == AUTO`: probably text without its quotes */
function findUnquotedText(expression: MessagePathExpression) {
  for (const node of expressionNodes(expression)) {
    if (
      node.kind === "binary" &&
      (node.op === "==" || node.op === "!=") &&
      node.right.kind === "path" &&
      node.right.messagePath.length === 0 &&
      /^\w+$/.test(node.right.topicNameRepr)
    ) {
      return node.right;
    }
  }
  return undefined;
}

/**
 * Why `expression` is not a valid path, if it is not. Its first topic is the path's topic; other
 * topics may only be read as plain fields, like modifier arguments.
 */
export function expressionProblem(
  expression: MessagePathExpression,
): MessagePathProblem | undefined {
  const paths = [...expressionPaths(expression)];
  const topicName = paths[0]?.topicName;
  const text = findUnquotedText(expression);
  if (text) {
    return {
      // Quotes would be wrong for a constant of a number field, which is not known here
      message: `${text.topicNameRepr} is not a topic. Compare with a number, or with text in quotes`,
      loc: text.topicLoc,
    };
  }
  for (const path of paths) {
    const last = path.messagePath.at(-1);
    const isUnfinished = last == undefined || (last.type === "name" && last.name === "");
    if (path.topicName !== topicName && isUnfinished) {
      return { message: `Pick a field of ${path.topicNameRepr}`, loc: pathRange(path) };
    }
    if (
      path.topicName !== topicName &&
      (path.messagePath[0]?.type !== "name" ||
        path.messagePath.some(
          (part) =>
            !(
              (part.type === "name" && part.name !== "") ||
              (part.type === "slice" && typeof part.start === "number" && part.start === part.end)
            ),
        ))
    ) {
      const message = `${path.topicNameRepr}: fields of other topics than ${paths[0]!.topicNameRepr} must be plain fields like ${path.topicNameRepr}.field or ${path.topicNameRepr}.values[0]`;
      return { message, loc: pathRange(path) };
    }
  }
  const stream = expressionParts(expression).find(isStreamModifier);
  return (
    stream && {
      message:
        "Only numbers can be combined with a time-series function. For fields, put it after all of them: (a - b).derivative()",
      loc: stream.loc,
    }
  );
}

/**
 * `path` with its own topic left out where a filter of points names it: `/a.points[:].t` in
 * `/a.points[:]{t<(/a.points[:].t).@mean}` is read from the same message as `points[:].t`. There
 * `t.@mean` is `(t).@mean`, that of all points, as one point has only one `t`.
 */
function withOwnPoints(path: MessagePath): MessagePath {
  if (!path.messagePath.some((part) => part.type === "expression" || part.type === "filter")) {
    return path;
  }
  const inFilter = (node: MessagePathExpression): MessagePathExpression => {
    if (node.kind !== "path") {
      return node;
    }
    const [first, ...rest] = node.messagePath;
    // A topic without a slash reads as a field
    const isOwnField =
      node.topicName === "" && first?.type === "name" && first.name === path.topicName;
    const isOwn = node.topicName === "" || node.topicName === path.topicName;
    const parts = isOwnField ? rest : isOwn ? node.messagePath : [];
    if (isPointList(parts)) {
      return ofAllPoints({
        ...node,
        topicName: "",
        topicNameRepr: "",
        messagePath: inParts(parts),
      });
    }
    return node.topicName === "" ? ofAllPoints(node) : node;
  };
  const inParts = (parts: readonly MessagePathPart[]): MessagePathPart[] =>
    parts.map((part, i) => {
      if (part.type === "expression") {
        return {
          ...part,
          expression: mapExpression(part.expression, (node) =>
            node.kind === "path" ? { ...node, messagePath: inParts(node.messagePath) } : node,
          ),
        };
      }
      const list = parts.slice(0, i).filter((each) => each.type !== "filter");
      return part.type === "filter" && part.expression && isPointList(list.slice(-2))
        ? { ...part, expression: mapExpression(part.expression, inFilter) }
        : part;
    });
  return { ...path, messagePath: inParts(path.messagePath) };
}

/** A path `t.@min` as `(t).@min` */
export function ofAllPoints(node: MessagePathExpression): MessagePathExpression {
  if (node.kind !== "path") {
    return node;
  }
  const { messagePath } = node;
  const index = messagePath.findIndex(isArrayReducer);
  const field = messagePath.slice(0, index);
  const modifiers = messagePath.slice(index);
  const isOfField = index > 0 && field.at(-1)?.type !== "slice" && field.at(-1)?.type !== "filter";
  return isOfField && modifiers.every((part) => part.type === "modifier")
    ? {
        kind: "modified",
        expression: { ...node, messagePath: field },
        modifiers,
        end: field.at(-1)?.loc?.end ?? 0,
      }
    : node;
}

/** Whether `parts` start with `points[…]` */
function isPointList([first, second]: readonly MessagePathPart[]): boolean {
  return first?.type === "name" && first.name === "points" && second?.type === "slice";
}

const STREAM_RESULT: MessagePathExpression = {
  kind: "path",
  topicName: "",
  topicNameRepr: "",
  messagePath: [],
};

/**
 * `/a.x.derivative()` and the math after it of `/a.x.derivative() * 3.6`. The math has one
 * time-series function and otherwise constants.
 */
function splitMathAfter(root: MessagePathExpression): {
  expression: MessagePathExpression;
  mathAfter?: MessagePathExpression;
} {
  const [stream, ...others] = [...expressionNodes(root)].filter((node) =>
    stepsOf(node).some(isStreamModifier),
  );
  if (!stream || stream === root || others.length > 0) {
    return { expression: root };
  }
  // Its copy in the mapped tree still has the same steps
  const mathAfter = mapExpression(root, (node) =>
    stepsOf(node) === stepsOf(stream) ? STREAM_RESULT : node,
  );
  return [...expressionPaths(mathAfter)].every((node) => node === STREAM_RESULT)
    ? { expression: stream, mathAfter }
    : { expression: root };
}

/** The message path of `path`, whose time-series modifiers are still among its parts. */
function parseParts(path: string): MessagePath | undefined {
  const root = parsePath(path).result;
  if (!root) {
    return undefined;
  }
  const { expression, mathAfter } = splitMathAfter(root);
  const result = pathOfExpression(path, expression);
  return result && mathAfter ? { ...result, mathAfter } : result;
}

function pathOfExpression(
  path: string,
  expression: MessagePathExpression,
): MessagePath | undefined {
  if (expression.kind === "path") {
    const { topicName, topicNameRepr, topicLoc, messagePath } = expression;
    return { topicName, topicNameRepr, topicLoc, messagePath, modifier: undefined };
  }
  // `(a - b).@derivative`: the modifiers after the outer parentheses apply to the whole result
  const outer = expression.kind === "modified" ? expression : undefined;
  const inner = outer?.expression ?? expression;
  if (expressionProblem(inner) != undefined) {
    return undefined;
  }
  const text = outer ? path.slice(0, outer.end) : path;
  const repr = text.trim();
  const start = text.length - text.trimStart().length;
  return {
    topicName: expressionPaths(inner).next().value?.topicName ?? "",
    topicNameRepr: "",
    messagePath: [
      {
        type: "expression",
        expression: inner,
        repr,
        loc: { start, end: start + repr.length },
      },
      ...(outer?.modifiers ?? []),
    ],
    // Same keys as a plain path, so readers of paths see one object shape
    modifier: undefined,
  };
}

/** Index of the time-series modifier, skipping a leading `.@unwrap` that another one follows */
function streamModifierIndex(parts: readonly MessagePathPart[]): {
  index: number;
  unwrapFirst: boolean;
} {
  const firstIndex = parts.findIndex(isStreamModifier);
  const first = parts[firstIndex];
  const next = parts[firstIndex + 1];
  const unwrapFirst =
    first?.type === "modifier" &&
    first.name === "unwrap" &&
    next?.type === "modifier" &&
    next.name !== "unwrap" &&
    isStreamModifier(next);
  return { index: unwrapFirst ? firstIndex + 1 : firstIndex, unwrapFirst };
}

/** The part that may not follow a time-series modifier among `parts`: only other modifiers may. */
function partAfterStreamProblem(parts: readonly MessagePathPart[]): MessagePathPart | undefined {
  const { index } = streamModifierIndex(parts);
  return index < 0
    ? undefined
    : parts.slice(index + 1).find((part) => part.type !== "modifier" || isStreamModifier(part));
}

function parseUncached(path: string): MessagePath | undefined {
  try {
    const parsed = parseParts(path);
    const result = parsed && withOwnPoints(parsed);
    // A time-series modifier like `.@derivative` is computed across messages. At most one is
    // allowed (two if the first is `.@unwrap`), and only modifiers may follow it. Inputs check that those are scalar.
    const parts = result?.messagePath ?? [];
    const { index, unwrapFirst: isUnwrapFirst } = streamModifierIndex(parts);
    const stream = parts[index];
    if (result && stream?.type === "modifier") {
      // Without a topic there are no samples over time
      if (result.topicName === "" || partAfterStreamProblem(parts)) {
        return undefined;
      }
      const after = parts.slice(index + 1) as MessagePathModifier[];
      result.modifier = stream.name;
      result.modifierLoc = stream.loc;
      if (isUnwrapFirst) {
        result.unwrapFirst = true;
      }
      if (after.length > 0) {
        result.modifiersAfter = after;
      }
      result.messagePath = parts.slice(0, isUnwrapFirst ? index - 1 : index);
    }
    return result;
  } catch (err: unknown) {
    console.error("Error parsing message path", err);
    return undefined;
  }
}

// `-` and `/` are also part of names, but not after a space, a bracket or a field
const BINARY_OPERATOR =
  /\*\*|[=!<>]=|[*%+<>]|(?<=[\w)\]] +)(?<!\b(?:and|or|not) +)-(?=\S)|(?<=[)\]])[-/](?=[\w/($])|(?<=\.[\w-]*\w)(?:-(?=[/(])|\/(?=[\d/($]))|(?<=(?:^|[\s(])\d+)\/(?=\w+\()/g;
const QUOTED = /(["'`])(?:(?!\1)[^\\]|\\.)*(?:\1|$)/g;
const FILTER_OR_ARGUMENTS =
  /\{(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^}"'])*(?:\}|$)|@\w*\([^)]*(?:\)|$)/g;

const mask = (text: string) => "x".repeat(text.length);

/** `operator` with the spaces it lacks at `loc` */
function spacedOperator(path: string, { start, end }: SourceRange, operator: string): string {
  const before = /\s/.test(path.charAt(start - 1)) ? "" : " ";
  const after = /\s/.test(path.charAt(end)) ? "" : " ";
  return before + operator + after;
}

/** A binary operator touching a neighbor, outside filters, modifier arguments and quotes. */
function findUnspacedOperator(path: string): MessagePathProblem | undefined {
  const masked = path.replace(QUOTED, mask).replace(FILTER_OR_ARGUMENTS, mask);
  for (const { 0: operator, index: start } of masked.matchAll(BINARY_OPERATOR)) {
    const loc = { start, end: start + operator.length };
    if (/\S/.test(masked.charAt(start - 1)) || /\S/.test(masked.charAt(loc.end))) {
      return {
        message: "Put spaces around operators, like /a.x - /a.y",
        loc,
        fix: spacedOperator(path, loc, operator),
      };
    }
  }
  return undefined;
}

const OPERATORS = ["==", "!=", ">=", "<=", ">", "<"];
const OPERATORS_ELSEWHERE: Record<string, string> = {
  "&&": "and",
  "||": "or",
  "^": "**",
  "=": "==",
  "===": "==",
  "!==": "!=",
  "<>": "!=",
  "=!": "!=",
  "=>": ">=",
  "=<": "<=",
};

/** An operator of other languages, like `&&`. Not a `=` or `!` at the end: another may follow. */
function findForeignOperator(path: string): MessagePathProblem | undefined {
  const unquoted = path.replace(QUOTED, mask);
  for (const { 0: foreign, index: start } of unquoted.matchAll(/&&|\|\||\^|[=!<>~]+/g)) {
    const loc = { start, end: start + foreign.length };
    if (OPERATORS.includes(foreign) || (loc.end === path.length && /^[=!]$/.test(foreign))) {
      continue;
    }
    const operator = OPERATORS_ELSEWHERE[foreign];
    // Comparisons in a filter need no spaces: `{id==1}`
    const isInFilter = unquoted.replace(FILTER_OR_ARGUMENTS, mask)[start] !== foreign[0];
    const isCompact = isInFilter && operator != undefined && OPERATORS.includes(operator);
    return {
      message: `${foreign} is not an operator here`,
      loc,
      fix: isCompact || operator == undefined ? operator : spacedOperator(path, loc, operator),
    };
  }
  return undefined;
}

const MAX_FIXES = 20;

/**
 * `problem` without its fix if that would not lead to a path that parses, also after the fixes
 * offered next.
 */
export function withWorkingFix(path: string, problem: MessagePathProblem): MessagePathProblem {
  let fixed = path;
  let next = problem;
  for (let i = 0; i < MAX_FIXES && next.loc && next.fix != undefined; i++) {
    fixed = fixed.slice(0, next.loc.start) + next.fix + fixed.slice(next.loc.end);
    const left = findSyntaxProblem(fixed);
    if (left == undefined) {
      return problem;
    }
    next = left;
  }
  return { ...problem, fix: undefined };
}

/**
 * Why and where `path` does not parse, for showing in the input; undefined if it parses. Only the
 * parsed path is cached, so this parses again.
 */
export function messagePathSyntaxError(path: string): MessagePathProblem | undefined {
  const problem = findSyntaxProblem(path);
  return problem && withWorkingFix(path, problem);
}

function findSyntaxProblem(path: string): MessagePathProblem | undefined {
  if (parseMessagePath(path) != undefined) {
    return undefined;
  }
  const { result: expression, offset, unclosed } = parsePath(path);
  const parts = expression ? stepsOf(splitMathAfter(expression).expression) : [];
  const streams = [...(expression ? expressionNodes(expression) : [])].flatMap(
    (node) => stepsOf(node).find(isStreamModifier) ?? [],
  );
  if (streams.length > 1) {
    return {
      message: "Only one time-series function like .derivative() is allowed",
      loc: streams[1]!.loc,
    };
  }
  const readsTopic =
    expression && [...expressionPaths(expression)].some(({ topicName }) => topicName !== "");
  if (streams[0] && readsTopic === false) {
    return {
      message: "A time-series function needs a topic, whose values change over time",
      loc: streams[0].loc,
    };
  }
  const inner = expression?.kind === "modified" ? expression.expression : expression;
  const problem = inner && inner.kind !== "path" ? expressionProblem(inner) : undefined;
  if (problem) {
    return problem;
  }
  const misplaced = partAfterStreamProblem(parts);
  if (misplaced) {
    return {
      message:
        "Only functions of one number may follow a time-series function like .derivative(), and only one is allowed (after .unwrap(), one more)",
      loc: misplaced.loc,
    };
  }
  const misused = findForeignOperator(path) ?? findUnspacedOperator(path);
  if (misused) {
    return misused;
  }
  if (offset < path.length) {
    return {
      message: `Unexpected "${path[offset]}" at column ${offset + 1}`,
      loc: { start: offset, end: offset + 1 },
    };
  }
  const trimmedEnd = path.trimEnd().length;
  if (unclosed != undefined) {
    return {
      message: `"${path[unclosed]}" is not closed`,
      loc: { start: unclosed, end: trimmedEnd },
    };
  }
  // The end is missing: point at the last word, e.g. the operator in `/a.x -`
  const start = path.slice(0, trimmedEnd).search(/\S+$/);
  return {
    message: "Incomplete path",
    ...(start >= 0 ? { loc: { start, end: trimmedEnd } } : {}),
  };
}

export { parseMessagePath };
