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
import {
  MessagePath,
  MessagePathExpression,
  MessagePathModifier,
  MessagePathPart,
  MessagePathProblem,
  SourceRange,
} from "./types";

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

/** Where a path was read: from its topic to its last part. */
export function pathRange(path: {
  topicLoc?: SourceRange;
  messagePath: readonly MessagePathPart[];
}): SourceRange | undefined {
  const start = path.topicLoc;
  return start && { start: start.start, end: (path.messagePath.at(-1)?.loc ?? start).end };
}

function findStreamModifier(expression: MessagePathExpression): MessagePathPart | undefined {
  for (const node of expressionNodes(expression)) {
    const parts =
      node.kind === "path" ? node.messagePath : node.kind === "modified" ? node.modifiers : [];
    const found = parts.find(isStreamModifier);
    if (found) {
      return found;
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
  const stream = findStreamModifier(expression);
  return (
    stream && {
      message:
        "Time-series modifiers like .@derivative go after the whole expression: (a - b).@derivative",
      loc: stream.loc,
    }
  );
}

/** Parse `path` as an expression like `/a.x - /a.y`, once it failed to parse as a plain path. */
function parseExpression(path: string): MessagePath | undefined {
  const expression = feed<MessagePathExpression>(expressionGrammar, path);
  if (!expression) {
    return undefined;
  }
  if (expression.kind === "path") {
    // A plain path with surrounding spaces or parentheses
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

/** The first parse of `text`, or undefined if it does not parse (nearley throws then). */
function feed<T>(grammarToUse: Grammar, text: string): T | undefined {
  try {
    return new Parser(grammarToUse).feed(text).results[0] as T | undefined;
  } catch {
    return undefined;
  }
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
    const result = feed<MessagePath>(grammarObj, path) ?? parseExpression(path);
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

/** The parts of a nearley parser state read here; `Parser.save` types its result loosely. */
type ParserState = {
  rule: { symbols: readonly (string | { literal?: string })[] };
  /** How many symbols of the rule were read */
  dot: number;
  isComplete: boolean;
  /** Offset where the rule starts */
  reference: number;
};

const OPENERS = new Set(["[", "{", "(", '"', "'", "`"]);

/** Where the innermost bracket or quote still open at the end of the input was opened. */
function findUnclosed(parser: Parser): number | undefined {
  const { states } = parser.save() as unknown as { states: readonly ParserState[] };
  let start: number | undefined;
  for (const { rule, dot, isComplete, reference } of states) {
    const first = rule.symbols[0];
    const isOpen =
      dot > 0 && !isComplete && typeof first === "object" && OPENERS.has(first.literal ?? "");
    if (isOpen && (start == undefined || reference > start)) {
      start = reference;
    }
  }
  return start;
}

/** Feeds `text` and keeps how far the parser got: the offset of an error, or the end. */
function tryParse(
  grammarToUse: Grammar,
  text: string,
): { parser: Parser; offset: number; result: unknown } {
  const parser = new Parser(grammarToUse);
  try {
    parser.feed(text);
  } catch (err: unknown) {
    return { parser, offset: (err as { offset?: number }).offset ?? 0, result: undefined };
  }
  return { parser, offset: text.length, result: parser.results[0] };
}

/**
 * Why and where `path` does not parse, for showing in the input; undefined if it parses. The parser
 * keeps no other error state, so this parses again.
 */
export function messagePathSyntaxError(path: string): MessagePathProblem | undefined {
  if (parseMessagePath(path) != undefined) {
    return undefined;
  }
  const plain = tryParse(grammarObj, path);
  const whole = tryParse(expressionGrammar, path);
  const expression = whole.result as MessagePathExpression | undefined;
  const parts =
    (plain.result as MessagePath | undefined)?.messagePath ??
    (expression?.kind === "path"
      ? expression.messagePath
      : expression?.kind === "modified"
        ? expression.modifiers
        : []);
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
  const offset = Math.max(plain.offset, whole.offset);
  if (offset < path.length) {
    return {
      message: `Unexpected "${path[offset]}" at column ${offset + 1}`,
      loc: { start: offset, end: offset + 1 },
    };
  }
  const trimmedEnd = path.trimEnd().length;
  for (const { parser, offset: reached } of [plain, whole]) {
    const start = reached === path.length ? findUnclosed(parser) : undefined;
    if (start != undefined) {
      return { message: `"${path[start]}" is not closed`, loc: { start, end: trimmedEnd } };
    }
  }
  // The end is missing: point at the last word, e.g. the operator in `/a.x -`
  const start = path.slice(0, trimmedEnd).search(/\S+$/);
  return {
    message: "Incomplete path",
    ...(start >= 0 ? { loc: { start, end: trimmedEnd } } : {}),
  };
}

export { parseMessagePath };
