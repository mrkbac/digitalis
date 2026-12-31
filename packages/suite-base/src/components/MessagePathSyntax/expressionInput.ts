// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  FLOAT64_STRUCTURE,
  IN_FRAME,
  isNumericStructure,
  isTopicArg,
  parseMessagePath,
  expressionNodes,
  expressionPaths,
  expressionPathStructure,
  pathRange,
  MessagePath,
  MessagePathExpression,
  MessagePathModifier,
  MessagePathPart,
  MessagePathProblem,
  modifierDocs,
  modifierResultStructure,
  quoteTopicNameIfNeeded,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
  SourceRange,
} from "@digitalis/message-path";
import { Topic } from "@digitalis/suite-base/players/types";
import { closestName } from "@digitalis/suite-base/util/closestName";

import { modifierFix, traversalProblem, traverseStructure } from "./messagePathsForDatatype";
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

/**
 * Offset of the modifier name being typed after a group, e.g. 16 in `(/a.x - /b.x).@a`, and whether
 * the group is the whole expression, so that a time-series modifier may follow.
 */
export function groupModifierStart(path: string): { start: number; isWhole: boolean } | undefined {
  const { closed } = scanOperands(path);
  const typed =
    closed && /^(?:\.@[\w-]+(?:\([^()]*\))?)*\.@(?=[\w-]*$)/.exec(path.slice(closed.end))?.[0];
  return typed != undefined
    ? { start: closed!.end + typed.length, isWhole: path.slice(0, closed!.start).trim() === "" }
    : undefined;
}

function scanOperands(path: string): {
  start: number;
  groups: number;
  /** The group closed last */
  closed?: SourceRange;
} {
  let start = 0;
  const groups: number[] = []; // where the open grouping parentheses are
  let closed: SourceRange | undefined;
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
        groups.push(i);
      }
    } else if (char === ")") {
      if (nesting > 0) {
        nesting--;
      } else {
        closed = { start: groups.pop() ?? 0, end: i + 1 };
      }
    } else if (char === " " && nesting === 0) {
      start = i + 1;
    }
  }
  return { start, groups: groups.length, closed };
}

/**
 * What is missing from the data source to check the fields of a path. Undefined for a topic that
 * has no schema: nothing is missing, but its fields can't be checked either.
 */
export function missingData(
  { topicName, topicNameRepr, topicLoc }: Omit<MessagePath, "modifier">,
  topicsByName: ReadonlyMap<string, Topic>,
  structures: Record<string, MessagePathStructureItem>,
  validTopics?: readonly string[],
): MessagePathProblem | undefined {
  const topic = topicsByName.get(topicName);
  if (!topic) {
    const names = validTopics?.filter((name) => topicsByName.has(name)) ?? [...topicsByName.keys()];
    // `-/a` reads as a topic name, but was probably meant as minus `/a`
    const isNegated = /^-(?!-)/.test(topicName);
    const name = isNegated ? topicName.slice(1) : topicName;
    const closest = names.includes(name)
      ? name
      : name.startsWith("-")
        ? undefined
        : closestName(name, names);
    return {
      message: `Topic ${topicNameRepr} is not in the current data`,
      loc: topicLoc,
      fix:
        closest != undefined
          ? `${isNegated ? "- " : ""}${quoteTopicNameIfNeeded(closest)}`
          : undefined,
    };
  }
  return topic.schemaName != undefined && structures[topic.schemaName] == undefined
    ? { message: `The schema ${topic.schemaName} is not loaded, so the fields can't be checked` }
    : undefined;
}

/** Whether a filter compares nothing yet, like `{}` or `{key}`. */
export function isUnfinishedFilter(part: MessagePathPart): boolean {
  return part.type === "filter" && part.operator == undefined && part.logic == undefined;
}

/** What is missing after `.@` or `.@mul` */
function unfinishedModifierText({ name, repr }: MessagePathModifier): string | undefined {
  if (repr === "") {
    return "Pick a function";
  }
  if (name === IN_FRAME) {
    return "@in works only in the Filter and Computed fields of a point cloud in the 3D panel for now";
  }
  const examples = modifierDocs(name)?.suggest ?? [];
  return repr === name && examples.length > 0 && examples.every((example) => example.includes("("))
    ? `.@${name} needs a value, like .@${examples[0]}`
    : undefined;
}

/** Why `part` does not fit `item`, or why no item fits it if that is undefined. */
export function partProblemText(
  part: Exclude<MessagePathPart, { type: "expression" }>,
  item?: MessagePathStructureItem,
): string {
  switch (part.type) {
    case "name":
      return part.repr === ""
        ? "Pick a field"
        : item?.structureType === "array"
          ? `Pick an element before .${part.repr}, like [0] or [:]`
          : `No such field: .${part.repr}`;
    case "slice":
      return "Only arrays can be indexed with [ ]";
    case "filter":
      return isUnfinishedFilter(part)
        ? `The filter {${part.repr}} is not finished`
        : `The filter {${part.repr}} does not fit this field`;
    case "modifier":
      return (
        unfinishedModifierText(part) ??
        `.@${part.repr} is unknown${item ? " or does not fit this field" : ""}`
      );
  }
}

/** Why `parts` are wrong whatever they apply to, for when the structure before them is not known. */
export function certainProblem(
  parts: readonly MessagePathPart[],
  options: { streamModifiers: boolean },
): MessagePathProblem | undefined {
  for (const part of parts) {
    if (part.type === "filter" && isUnfinishedFilter(part)) {
      return { message: partProblemText(part), loc: part.loc };
    }
    if (part.type === "modifier" && modifierResultStructure(part, undefined) == undefined) {
      const fix = modifierFix(part, undefined, options);
      return { message: partProblemText(part), loc: part.loc, fix };
    }
  }
  return undefined;
}

/** An unknown field of another topic in a modifier, like `/b.y` in `/a.x.@add(/b.y)`. */
export function modifierArgProblem(
  text: string,
  { messagePath, modifiersAfter = [] }: MessagePath,
  topicsByName: ReadonlyMap<string, Topic>,
  structures: Record<string, MessagePathStructureItem>,
): MessagePathProblem | undefined {
  const parts = messagePath.flatMap((part) =>
    part.type !== "expression"
      ? [part]
      : [...expressionNodes(part.expression)].flatMap((node) =>
          node.kind === "path" ? node.messagePath : node.kind === "modified" ? node.modifiers : [],
        ),
  );
  for (const part of [...parts, ...modifiersAfter]) {
    if (part.type !== "modifier" || !part.loc) {
      continue;
    }
    let end = part.loc.start;
    for (const arg of part.args.filter(isTopicArg)) {
      const name = `${arg.topicName}.${arg.path.join(".")}`;
      const start = text.indexOf(name, end);
      end = start + name.length;
      const structure = structures[topicsByName.get(arg.topicName)?.schemaName ?? ""];
      const argPath = parseMessagePath(name);
      if (!structure || !argPath) {
        continue;
      }
      const traversal = traverseStructure(structure, argPath.messagePath);
      if (!traversal.valid || traversal.structureItem == undefined) {
        const { loc, fix } = traversalProblem(argPath, traversal, structure, {
          streamModifiers: false,
          noArithmetic: true,
        });
        return {
          message: `No such field: ${name}`,
          loc: loc && { start: start + loc.start, end: start + loc.end },
          fix,
        };
      }
    }
  }
  return undefined;
}

// Time-series modifiers go after an expression, not on its operands
const NO_STREAM = { streamModifiers: false };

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
  options: { streamModifiers: boolean; validTopics?: readonly string[] } = NO_STREAM,
):
  | { problem: MessagePathProblem }
  | { structure: MessagePathStructureItem; unchecked?: MessagePathProblem }
  | undefined {
  const [part] = path.messagePath;
  if (part?.type !== "expression") {
    return undefined;
  }
  // `(/a.items[:]{x>1}).@length` counts elements, whatever they are
  const counted = new Set<MessagePathExpression>();
  const after = path.messagePath[1];
  if (after?.type === "modifier" && after.name === "length") {
    counted.add(part.expression);
  }
  for (const node of expressionNodes(part.expression)) {
    if (node.kind === "modified" && node.modifiers[0]?.name === "length") {
      counted.add(node.expression);
    }
  }
  const arrays = new Set<MessagePathExpression>();
  const maybeArrays = new Set<MessagePathExpression>();
  // Kept until the end, so an error in another operand is reported first
  let unchecked: MessagePathProblem | undefined;
  for (const operand of expressionPaths(part.expression)) {
    const topic = topicsByName.get(operand.topicName);
    if (topic?.schemaName == undefined || structures[topic.schemaName] == undefined) {
      const problem = certainProblem(operand.messagePath, NO_STREAM);
      if (problem != undefined) {
        return { problem };
      }
      unchecked ??= missingData(operand, topicsByName, structures, options.validTopics);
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
      const misfit = traversal.msgPathPart;
      const message =
        structureItem != undefined && misfit != undefined && misfit.type !== "expression"
          ? partProblemText(misfit, structureItem)
          : operand.messagePath.at(-1)?.type === "name" && name.endsWith(".")
            ? "Pick a field"
            : `No such field: ${name}`;
      const structure = structures[topic.schemaName];
      return {
        problem: { message, ...traversalProblem(operand, traversal, structure, NO_STREAM) },
      };
    }
    const element = structureItem.structureType === "array" ? structureItem.next : structureItem;
    if (element.structureType !== "primitive" && !counted.has(operand)) {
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
  if ("structure" in ofArray) {
    return { ...ofArray, unchecked };
  }
  const { problem } = ofArray;
  const isProblem = (other: MessagePathPart): other is MessagePathModifier =>
    other.type === "modifier" && other.loc === problem.loc;
  const outer = path.messagePath.find(isProblem);
  const modifier =
    outer ??
    [...expressionNodes(part.expression)]
      .flatMap((node) => (node.kind === "modified" ? node.modifiers : []))
      .find(isProblem);
  if (!modifier) {
    return ofArray;
  }
  return {
    problem: {
      ...problem,
      message: unfinishedModifierText(modifier) ?? problem.message,
      fix: modifierFix(modifier, FLOAT64_STRUCTURE, outer ? options : NO_STREAM),
    },
  };
}
