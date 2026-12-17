// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  expressionPaths,
  MessagePath,
  MessagePathStructureItemMessage,
} from "@digitalis/message-path";
import { Topic } from "@digitalis/suite-base/players/types";

import { traverseStructure } from "./messagePathsForDatatype";
import { stringifyMessagePath } from "./stringifyRosPath";

/**
 * Offset where the operand at the end of an expression starts, e.g. 7 in `/a.x - /a.`, so it can
 * be completed like a path of its own. 0 for a plain path. Spaces and grouping parentheses separate
 * operands; spaces inside filters, quotes and modifier arguments (`.@mul(2, 3)`) do not.
 */
export function lastOperandStart(path: string): number {
  let start = 0;
  let quote: string | undefined;
  let nesting = 0; // brackets, braces and modifier arguments
  for (let i = 0; i < path.length; i++) {
    const char = path[i]!;
    if (quote != undefined) {
      if (char === "\\" && quote !== "`") {
        i++;
      } else if (char === quote) {
        quote = undefined;
      }
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "[" || char === "{") {
      nesting++;
    } else if (char === "]" || char === "}") {
      nesting = Math.max(0, nesting - 1);
    } else if (char === "(") {
      // A modifier's arguments follow a name: `.@mul(`; grouping follows a space or `(`
      if (nesting > 0 || /[\w@]/.test(path[i - 1] ?? " ")) {
        nesting++;
      } else {
        start = i + 1;
      }
    } else if (char === ")") {
      if (nesting > 0) {
        nesting--;
      }
    } else if (char === " " && nesting === 0) {
      start = i + 1;
    }
  }
  return start;
}

/**
 * Why the operands of an expression path do not fit their topics, e.g. an unknown field; undefined
 * if they do or `path` is no expression.
 */
export function expressionOperandProblem(
  path: MessagePath,
  topicsByName: ReadonlyMap<string, Topic>,
  structures: Record<string, MessagePathStructureItemMessage>,
): string | undefined {
  const [part] = path.messagePath;
  if (part?.type !== "expression") {
    return undefined;
  }
  for (const operand of expressionPaths(part.expression)) {
    const topic = topicsByName.get(operand.topicName);
    if (!topic) {
      return `Unknown topic ${operand.topicNameRepr}`;
    }
    if (topic.schemaName == undefined) {
      continue;
    }
    const { valid, structureItem } = traverseStructure(
      structures[topic.schemaName],
      operand.messagePath,
    );
    // A missing last field traverses validly to nothing
    if (!valid || structureItem == undefined) {
      return `No such field: ${stringifyMessagePath(operand)}`;
    }
    const element = structureItem?.structureType === "array" ? structureItem.next : structureItem;
    if (element?.structureType !== "primitive") {
      return `${stringifyMessagePath(operand)} is not a number, string or boolean; pick a field`;
    }
  }
  return undefined;
}
