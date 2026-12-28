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
import { STREAM_MODIFIERS } from "./modifiers";
import { parsePath } from "./parser";
import {
  MessagePath,
  MessagePathExpression,
  MessagePathModifier,
  MessagePathPart,
  MessagePathProblem,
  SourceRange,
} from "./types";

function quoteIfNeeded(name: string, pattern: RegExp): string {
  return pattern.test(name) ? name : `"${name.replace(/[\\"]/g, (char) => `\\${char}`)}"`;
}

/** Wrap topic name in double quotes if it contains special characters. Pattern matches topics in parser.ts */
export const quoteTopicNameIfNeeded = (name: string): string =>
  quoteIfNeeded(name, /^[a-zA-Z0-9_/-]+$/);

/** Wrap field name in double quotes if it contains special characters. Pattern matches `#id` in parser.ts */
export const quoteFieldNameIfNeeded = (name: string): string =>
  quoteIfNeeded(name, /^[a-zA-Z0-9_-]+$/);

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
    case "path":
    case "literal":
    case "variable":
      break;
  }
}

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
  return [...expressionNodes(expression)].flatMap((node) =>
    node.kind === "path" ? node.messagePath : node.kind === "modified" ? node.modifiers : [],
  );
}

/** All parts of `path`, with those inside an expression instead of the expression itself */
export function flatParts(
  path: Pick<MessagePath, "messagePath" | "modifiersAfter">,
): MessagePathPart[] {
  return [...path.messagePath, ...(path.modifiersAfter ?? [])].flatMap((part) =>
    part.type === "expression" ? expressionParts(part.expression) : [part],
  );
}

/** Whether `path` reads global variables, which must be filled in before it is evaluated */
export function hasVariables(path: Pick<MessagePath, "messagePath" | "modifiersAfter">): boolean {
  return (
    path.messagePath.some(
      (part) =>
        part.type === "expression" &&
        [...expressionNodes(part.expression)].some((node) => node.kind === "variable"),
    ) ||
    flatParts(path).some((part) => {
      switch (part.type) {
        case "filter":
          return filterComparisons(part).some(({ value }) => isFilterVariable(value));
        case "slice":
          return typeof part.start === "object" || typeof part.end === "object";
        case "modifier":
          return part.args.some((arg) => typeof arg === "object" && "variableName" in arg);
        case "name":
        case "expression":
          return false;
      }
    })
  );
}

/** A copy of `expression` with each path replaced by `fn(path)` */
export function mapExpressionPaths(
  expression: MessagePathExpression,
  fn: (
    path: Extract<MessagePathExpression, { kind: "path" }>,
  ) => Extract<MessagePathExpression, { kind: "path" }>,
): MessagePathExpression {
  switch (expression.kind) {
    case "path":
      return fn(expression);
    case "unary":
      return { ...expression, operand: mapExpressionPaths(expression.operand, fn) };
    case "binary":
      return {
        ...expression,
        left: mapExpressionPaths(expression.left, fn),
        right: mapExpressionPaths(expression.right, fn),
      };
    case "modified":
      return { ...expression, expression: mapExpressionPaths(expression.expression, fn) };
    case "literal":
    case "variable":
      return expression;
  }
}

/** Where a path was read: from its topic to its last part. */
export function pathRange(path: {
  topicLoc?: SourceRange;
  messagePath: readonly MessagePathPart[];
}): SourceRange | undefined {
  const start = path.topicLoc;
  return start && { start: start.start, end: (path.messagePath.at(-1)?.loc ?? start).end };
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
  if (topicName == undefined) {
    return { message: "An expression must read at least one topic" };
  }
  for (const path of paths) {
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
        "Time-series modifiers like .@derivative go after the whole expression: (a - b).@derivative",
      loc: stream.loc,
    }
  );
}

/** The message path of `path`, whose time-series modifiers are still among its parts. */
function parseParts(path: string): MessagePath | undefined {
  const expression = parsePath(path).result;
  if (!expression) {
    return undefined;
  }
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
    topicName: expressionPaths(inner).next().value!.topicName,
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
    const result = parseParts(path);
    // A time-series modifier like `.@derivative` is computed across messages. At most one is
    // allowed (two if the first is `.@unwrap`), and only modifiers may follow it. Inputs check that those are scalar.
    const parts = result?.messagePath ?? [];
    const { index, unwrapFirst: isUnwrapFirst } = streamModifierIndex(parts);
    const stream = parts[index];
    if (result && stream?.type === "modifier") {
      if (partAfterStreamProblem(parts)) {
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

const BINARY_OPERATOR = /\*\*|[=!<>]=|[*%+<>]/g;

/** A binary operator touching a neighbor, outside filters, modifier arguments and quotes. */
function findUnspacedOperator(path: string): SourceRange | undefined {
  const masked = path.replace(
    /(["'`])(?:(?!\1)[^\\]|\\.)*(?:\1|$)|\{(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^}"'])*(?:\}|$)|@\w*\([^)]*(?:\)|$)/g,
    (text) => "x".repeat(text.length),
  );
  for (const { 0: operator, index: start } of masked.matchAll(BINARY_OPERATOR)) {
    const end = start + operator.length;
    if (/\S/.test(masked.charAt(start - 1)) || /\S/.test(masked.charAt(end))) {
      return { start, end };
    }
  }
  return undefined;
}

/**
 * Why and where `path` does not parse, for showing in the input; undefined if it parses. Only the
 * parsed path is cached, so this parses again.
 */
export function messagePathSyntaxError(path: string): MessagePathProblem | undefined {
  if (parseMessagePath(path) != undefined) {
    return undefined;
  }
  const { result: expression, offset, unclosed } = parsePath(path);
  const parts =
    expression?.kind === "path"
      ? expression.messagePath
      : expression?.kind === "modified"
        ? expression.modifiers
        : [];
  const inner = expression?.kind === "modified" ? expression.expression : expression;
  const problem = inner && inner.kind !== "path" ? expressionProblem(inner) : undefined;
  if (problem) {
    return problem;
  }
  const misplaced = partAfterStreamProblem(parts);
  if (misplaced) {
    return {
      message:
        "Only modifiers may follow a time-series modifier like .@derivative, and only one is allowed (after .@unwrap, one more)",
      loc: misplaced.loc,
    };
  }
  const operator = findUnspacedOperator(path);
  if (operator) {
    return { message: "Put spaces around operators, like /a.x - /a.y", loc: operator };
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
