// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  applyModifier,
  evaluateExpression,
  filterMatches,
  MessagePath,
  MessagePathExpression,
  MessagePathExpressionPart,
  ResolveTopicArg,
  sliceIndexRange,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { originalReceiveTime } from "@digitalis/suite-base/players/originalReceiveTime";
import { MessageEvent } from "@digitalis/suite-base/players/types";
import { isTypedArray } from "@digitalis/suite-base/types/isTypedArray";

import type { TopicArgIndex } from "./TopicArgIndex";

/**
 * Execute the given message path to extract item(s) from the message. Modifier arguments from
 * other topics (`.@sub(/other.data)`) are read from `topicArgs`; without it such items are dropped.
 */
export function simpleGetMessagePathDataItems(
  message: Immutable<MessageEvent>,
  filledInPath: Immutable<MessagePath>,
  topicArgs?: TopicArgIndex,
): unknown[] {
  // We don't care about messages that don't match the topic we're looking for.
  if (message.topic !== filledInPath.topicName) {
    return [];
  }
  const resolveTopicArg = topicArgs?.resolverFor(filledInPath, message.receiveTime);
  // An expression is always the first part. Kept apart from `traverse`: running both through it
  // made plain paths about 10% slower.
  const [firstPart] = filledInPath.messagePath;
  if (firstPart?.type === "expression") {
    return expressionItems(filledInPath, message, resolveTopicArg);
  }

  const results: unknown[] = [];

  function traverse(value: unknown, pathIndex: number): void {
    const pathPart = filledInPath.messagePath[pathIndex];
    if (pathPart == undefined) {
      results.push(value);
      return;
    }
    if (value == undefined) {
      return;
    }
    switch (pathPart.type) {
      case "slice": {
        if (!Array.isArray(value) && !isTypedArray(value)) {
          return;
        }
        if (typeof pathPart.start === "object" || typeof pathPart.end === "object") {
          throw new Error("Variables in slices are not supported");
        }
        const { first, last } = sliceIndexRange(pathPart.start, pathPart.end, value.length);
        for (let i = first; i <= last; i++) {
          traverse(value[i], pathIndex + 1);
        }
        return;
      }
      case "filter":
        if (!filterMatches(pathPart, value)) {
          return undefined;
        }
        traverse(value, pathIndex + 1);
        return;
      case "name":
        if (typeof value !== "object") {
          return undefined;
        }
        traverse((value as Record<string, unknown>)[pathPart.name], pathIndex + 1);
        return;
      case "modifier": {
        const modified = applyModifier(
          value,
          pathPart,
          resolveTopicArg,
          originalReceiveTime(message),
        );
        if (modified != undefined) {
          traverse(modified, pathIndex + 1);
        }
        return;
      }
    }
  }
  traverse(message.message, 0);

  return results;
}

/**
 * Items of a path that starts with an expression: only modifiers may follow it. Not
 * `forEachExpressionValue`: calling it from here made plain paths 4% slower in Plot benchmarks.
 */
function expressionItems(
  filledInPath: Immutable<MessagePath>,
  event: Immutable<MessageEvent>,
  resolveTopicArg: ResolveTopicArg | undefined,
): unknown[] {
  const receiveTime = originalReceiveTime(event);
  const [expressionPart, ...modifiers] = filledInPath.messagePath;
  let result = evaluateExpression(
    // Deeply readonly here; evaluation only reads it
    (expressionPart as Immutable<MessagePathExpressionPart>).expression as MessagePathExpression,
    filledInPath.topicName,
    event.message,
    resolveTopicArg,
    receiveTime,
  );
  // Modifiers apply to the whole result, so `(/a.v[:] * 2).@max` reduces the array
  for (const modifier of modifiers) {
    if (result == undefined) {
      break;
    }
    result =
      modifier.type === "modifier"
        ? applyModifier(result, modifier, resolveTopicArg, receiveTime)
        : undefined;
  }
  // An array result (`/t.x[:] * 2`) yields one item per element, like a slice
  const values = Array.isArray(result) || isTypedArray(result) ? Array.from(result) : [result];
  const results: unknown[] = [];
  for (const value of values) {
    if (value != undefined) {
      results.push(value);
    }
  }
  return results;
}
