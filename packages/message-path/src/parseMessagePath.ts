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

import { Grammar, Parser } from "nearley";

import grammar from "./grammar.gen";
import { STREAM_MODIFIERS } from "./modifiers";
import { MessagePath, MessagePathExpression, MessagePathModifier, MessagePathPart } from "./types";

const grammarObj = Grammar.fromCompiled(grammar);
const expressionGrammar = Grammar.fromCompiled({ ...grammar, ParserStart: "expressionMain" });

function quoteIfNeeded(name: string, pattern: RegExp): string {
  return pattern.test(name) ? name : `"${name.replace(/[\\"]/g, (char) => `\\${char}`)}"`;
}

/** Wrap topic name in double quotes if it contains special characters. Pattern matches `slashID` in grammar.ne */
export const quoteTopicNameIfNeeded = (name: string): string =>
  quoteIfNeeded(name, /^[a-zA-Z0-9_/-]+$/);

/** Wrap field name in double quotes if it contains special characters. Pattern matches `id` in grammar.ne */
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

function hasStreamModifier(expression: MessagePathExpression): boolean {
  for (const node of expressionNodes(expression)) {
    const parts =
      node.kind === "path" ? node.messagePath : node.kind === "modified" ? node.modifiers : [];
    if (parts.some(isStreamModifier)) {
      return true;
    }
  }
  return false;
}

/**
 * Why `expression` is not a valid path, if it is not. Its first topic is the path's topic; other
 * topics may only be read as plain fields, like modifier arguments.
 */
export function expressionProblem(expression: MessagePathExpression): string | undefined {
  const paths = [...expressionPaths(expression)];
  const topicName = paths[0]?.topicName;
  if (topicName == undefined) {
    return "An expression must read at least one topic";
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
      return `${path.topicNameRepr}: fields of other topics than ${paths[0]!.topicNameRepr} must be plain fields like ${path.topicNameRepr}.field or ${path.topicNameRepr}.values[0]`;
    }
  }
  if (hasStreamModifier(expression)) {
    return "Time-series modifiers like .@derivative go after the whole expression: (a - b).@derivative";
  }
  return undefined;
}

/** Parse `path` as an expression like `/a.x - /a.y`, once it failed to parse as a plain path. */
function parseExpression(path: string): MessagePath | undefined {
  const expression = feed<MessagePathExpression>(expressionGrammar, path);
  if (!expression) {
    return undefined;
  }
  if (expression.kind === "path") {
    // A plain path with surrounding spaces or parentheses
    const { topicName, topicNameRepr, messagePath } = expression;
    return { topicName, topicNameRepr, messagePath, modifier: undefined };
  }
  // `(a - b).@derivative`: the modifiers after the outer parentheses apply to the whole result
  const outer = expression.kind === "modified" ? expression : undefined;
  const inner = outer?.expression ?? expression;
  if (expressionProblem(inner) != undefined) {
    return undefined;
  }
  return {
    topicName: expressionPaths(inner).next().value!.topicName,
    topicNameRepr: "",
    messagePath: [
      {
        type: "expression",
        expression: inner,
        repr: (outer ? path.slice(0, outer.end) : path).trim(),
      },
      ...(outer?.modifiers ?? []),
    ],
    // Same keys as a plain path, so readers of paths see one object shape
    modifier: undefined,
  };
}

/** The first parse of `text`, or undefined if it does not parse (nearley throws then). */
function feed<T>(grammarToUse: Grammar, text: string): T | undefined {
  try {
    return new Parser(grammarToUse).feed(text).results[0] as T | undefined;
  } catch {
    return undefined;
  }
}

function parseUncached(path: string): MessagePath | undefined {
  try {
    const result = feed<MessagePath>(grammarObj, path) ?? parseExpression(path);
    // A time-series modifier like `.@derivative` is computed across messages. At most one is
    // allowed (two if the first is `.@unwrap`), and only modifiers may follow it. Inputs check that those are scalar.
    const parts = result?.messagePath ?? [];
    const firstIndex = parts.findIndex(isStreamModifier);
    const next = parts[firstIndex + 1];
    const first = parts[firstIndex];
    const isUnwrapFirst =
      first?.type === "modifier" &&
      first.name === "unwrap" &&
      next?.type === "modifier" &&
      next.name !== "unwrap" &&
      isStreamModifier(next);
    const index = isUnwrapFirst ? firstIndex + 1 : firstIndex;
    const stream = parts[index];
    if (result && stream?.type === "modifier") {
      const after: MessagePathModifier[] = [];
      for (const part of parts.slice(index + 1)) {
        if (part.type !== "modifier" || isStreamModifier(part)) {
          return undefined;
        }
        after.push(part);
      }
      result.modifier = stream.name;
      if (isUnwrapFirst) {
        result.unwrapFirst = true;
      }
      if (after.length > 0) {
        result.modifiersAfter = after;
      }
      result.messagePath = parts.slice(0, firstIndex);
    }
    return result;
  } catch (err: unknown) {
    console.error("Error parsing message path", err);
    return undefined;
  }
}

// A binary operator touching a neighbor, outside filters, modifier arguments and quotes
const UNSPACED_OPERATOR = /\S(?:\*\*|[*%+]|[=!<>]=|[<>])|(?:\*\*|[*%+]|[=!<>]=|[<>])\S/;

/**
 * Why `path` does not parse, for showing next to the input; undefined if it parses. The parser
 * keeps no other error state, so this parses again.
 */
export function messagePathSyntaxError(path: string): string | undefined {
  if (parseMessagePath(path) != undefined) {
    return undefined;
  }
  const parser = new Parser(expressionGrammar);
  let offset: number | undefined;
  try {
    parser.feed(path);
  } catch (err: unknown) {
    offset = (err as { offset?: number }).offset ?? 0;
  }
  // After an error the parser has no results
  const expression =
    offset == undefined ? (parser.results[0] as MessagePathExpression | undefined) : undefined;
  const STREAM_ORDER =
    "Only modifiers may follow a time-series modifier like .@derivative, and only one is allowed (after .@unwrap, one more)";
  if (expression?.kind === "path") {
    return STREAM_ORDER;
  }
  if (expression) {
    return (
      expressionProblem(expression.kind === "modified" ? expression.expression : expression) ??
      STREAM_ORDER
    );
  }
  const unquoted = path.replace(/(["'`])(?:(?!\1)[^\\]|\\.)*\1|\{[^}]*\}|@\w*\([^)]*\)/g, "x");
  if (UNSPACED_OPERATOR.test(unquoted)) {
    return "Put spaces around operators, like /a.x - /a.y";
  }
  if (offset == undefined || offset >= path.length) {
    return "Incomplete path";
  }
  return `Unexpected "${path[offset]}" at column ${offset + 1}`;
}

export { parseMessagePath };
