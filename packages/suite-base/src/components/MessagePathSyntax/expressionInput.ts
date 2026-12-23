// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  FLOAT64_STRUCTURE,
  isNumericStructure,
  parseMessagePath,
  expressionPaths,
  expressionPathStructure,
  pathRange,
  MessagePath,
  MessagePathExpression,
  MessagePathPart,
  MessagePathProblem,
  modifierResultStructure,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
} from "@digitalis/message-path";
import { Topic } from "@digitalis/suite-base/players/types";

import { traversalProblemRange, traverseStructure } from "./messagePathsForDatatype";
import { stringifyMessagePath } from "./stringifyRosPath";

/**
 * Offset where the operand at the end of an expression starts, e.g. 7 in `/a.x - /a.`, so it can
 * be completed like a path of its own. 0 for a plain path. Spaces and grouping parentheses separate
 * operands; spaces inside filters, quotes and modifier arguments (`.@mul(2, 3)`) do not.
 */
export function lastOperandStart(path: string): number {
  return scanOperands(path).start;
}

/**
 * Topic of the first operand of an expression whose last operand is being typed, e.g. `/a` in
 * `(/a.x - /b.`; undefined if the last operand is the first one.
 */
export function firstOperandTopic(path: string): string | undefined {
  const { start, groups } = scanOperands(path);
  if (start === 0) {
    return undefined;
  }
  // Complete the expression with a number for the operand being typed
  return parseMessagePath(`${path.slice(0, start)}0${")".repeat(groups)}`)?.topicName;
}

function scanOperands(path: string): { start: number; groups: number } {
  let start = 0;
  let groups = 0; // open grouping parentheses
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
        groups++;
      }
    } else if (char === ")") {
      if (nesting > 0) {
        nesting--;
      } else {
        groups = Math.max(0, groups - 1);
      }
    } else if (char === " " && nesting === 0) {
      start = i + 1;
    }
  }
  return { start, groups };
}

/**
 * What is missing from the data source to check the fields of a path. Undefined for a topic that
 * has no schema: nothing is missing, but its fields can't be checked either.
 */
export function missingDataText(
  { topicNameRepr }: Pick<MessagePath, "topicNameRepr">,
  topic: Topic | undefined,
  structures: Record<string, MessagePathStructureItem>,
): string | undefined {
  if (!topic) {
    return `Topic ${topicNameRepr} is not in the current data`;
  }
  return topic.schemaName != undefined && structures[topic.schemaName] == undefined
    ? `The schema ${topic.schemaName} is not loaded, so the fields can't be checked`
    : undefined;
}

/** Whether a filter compares nothing yet, like `{}` or `{key}`. */
export function isUnfinishedFilter(part: MessagePathPart): boolean {
  return part.type === "filter" && part.operator == undefined && part.logic == undefined;
}

/** Why `parts` are wrong whatever they apply to, for when the structure before them is not known. */
export function certainProblem(parts: readonly MessagePathPart[]): MessagePathProblem | undefined {
  for (const part of parts) {
    if (part.type === "filter" && isUnfinishedFilter(part)) {
      return { message: `The filter {${part.repr}} is not finished`, loc: part.loc };
    }
    if (part.type === "modifier" && modifierResultStructure(part, undefined) == undefined) {
      return { message: `.@${part.repr} is unknown`, loc: part.loc };
    }
  }
  return undefined;
}

const NUMBERS: MessagePathStructureItem = {
  structureType: "array",
  next: FLOAT64_STRUCTURE,
  datatype: "",
};

/** Whether `parts` may give several values, when the structure they apply to is not known. */
function mayGiveArray(parts: readonly MessagePathPart[]): boolean {
  if (parts.some((part) => part.type === "slice" && part.start !== part.end)) {
    return true;
  }
  // After a modifier like `.@sum` or `.@rpy`, also its fields are single values
  const isReduced = parts.some(
    (part) =>
      part.type === "modifier" && modifierResultStructure(part, NUMBERS)?.structureType !== "array",
  );
  // A filter keeps what it is applied to, also in `[0]{>0}`
  const last = parts.findLast((part) => part.type !== "modifier" && part.type !== "filter");
  return !isReduced && last?.type !== "slice";
}

/**
 * Why an expression path does not fit its topics, e.g. an unknown field or modifier, or the
 * structure of each item it gives. `unchecked` says what is missing to be sure: a topic or its
 * schema; the structure then holds for a plain value or an array, whichever fits.
 * Undefined if `path` is no expression.
 */
export function checkExpressionPath(
  path: MessagePath,
  topicsByName: ReadonlyMap<string, Topic>,
  structures: Record<string, MessagePathStructureItemMessage>,
):
  | { problem: MessagePathProblem }
  | { structure: MessagePathStructureItem; unchecked?: string }
  | undefined {
  const [part] = path.messagePath;
  if (part?.type !== "expression") {
    return undefined;
  }
  const arrays = new Set<MessagePathExpression>();
  const maybeArrays = new Set<MessagePathExpression>();
  // Kept until the end, so an error in another operand is reported first
  let unchecked: string | undefined;
  for (const operand of expressionPaths(part.expression)) {
    const topic = topicsByName.get(operand.topicName);
    if (topic?.schemaName == undefined || structures[topic.schemaName] == undefined) {
      const problem = certainProblem(operand.messagePath);
      if (problem != undefined) {
        return { problem };
      }
      unchecked ??= missingDataText(operand, topic, structures);
      // Fields of other topics are always single values
      if (operand.topicName === path.topicName && mayGiveArray(operand.messagePath)) {
        maybeArrays.add(operand);
      }
      continue;
    }
    const traversal = traverseStructure(structures[topic.schemaName], operand.messagePath);
    const { valid, structureItem } = traversal;
    const name = stringifyMessagePath(operand);
    const loc = pathRange(operand);
    // A missing last field traverses validly to nothing
    if (!valid || structureItem == undefined) {
      return {
        problem: {
          message: `No such field: ${name}`,
          loc: traversalProblemRange(operand, traversal),
        },
      };
    }
    const element = structureItem.structureType === "array" ? structureItem.next : structureItem;
    if (element.structureType !== "primitive") {
      return {
        problem: { message: `${name} is not a number, string or boolean; pick a field`, loc },
      };
    }
    if (operand.topicName !== path.topicName) {
      // Other topics are paired by one numeric value (int64 becomes a float)
      if (!isNumericStructure(element)) {
        return {
          problem: { message: `${name}: fields of other topics must be numbers`, loc },
        };
      }
      if (structureItem.structureType === "array") {
        return {
          problem: {
            message: `${name}: pick one element of another topic's array, like ${name}[0]`,
            loc,
          },
        };
      }
    } else if (
      structureItem.structureType === "array" ||
      operand.messagePath.some((p) => p.type === "slice" && p.start !== p.end)
    ) {
      arrays.add(operand);
    }
  }
  const result = expressionPathStructure(path, (operand) => arrays.has(operand));
  if ("structure" in result) {
    return { ...result, unchecked };
  }
  // The missing field may be an array, which more modifiers fit; what is wrong then is always wrong
  const ofArray = expressionPathStructure(
    path,
    (operand) => arrays.has(operand) || maybeArrays.has(operand),
  );
  return "structure" in ofArray ? { ...ofArray, unchecked } : ofArray;
}
