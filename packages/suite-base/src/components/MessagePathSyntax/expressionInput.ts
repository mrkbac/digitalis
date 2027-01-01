// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  FLOAT64_STRUCTURE,
  flatParts,
  isNumericStructure,
  isSelection,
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
  modifierResultStructure,
  quoteTopicNameIfNeeded,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
  SourceRange,
} from "@digitalis/message-path";
import { Topic } from "@digitalis/suite-base/players/types";
import { closestName } from "@digitalis/suite-base/util/closestName";

import {
  givesSeveral,
  modifierFix,
  traversalProblem,
  traverseStructure,
} from "./messagePathsForDatatype";
import { isUnfinishedFilter, partProblemText, unfinishedModifierText } from "./partProblemText";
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
  const { start, closing } = scanOperands(path);
  if (start === 0) {
    return undefined;
  }
  // Complete the expression with a number for the operand being typed
  const topicName = parseMessagePath(`${path.slice(0, start)}0${closing}`)?.topicName;
  return topicName === "" ? undefined : topicName;
}

/**
 * Offset after the `.` of the function being typed after a group or call, e.g. 14 in
 * `(/a.x - /b.x).a` and in `(/a.x - /b.x).@a`, whether the group is the whole expression, so that a
 * time-series modifier may follow, and the `operand` it applies to.
 */
export function groupModifierStart(
  path: string,
): { start: number; isWhole: boolean; operand: string } | undefined {
  const { closed } = scanOperands(path);
  const typed =
    closed &&
    /^(?:\.@[\w-]+(?:\([^()]*\))?|\.[\w-]+\([^()]*\))*\.(?=@?[\w-]*$)/.exec(
      path.slice(closed.end),
    )?.[0];
  if (typed == undefined) {
    return undefined;
  }
  const start = closed!.end + typed.length;
  return {
    start,
    isWhole: path.slice(0, closed!.start).trim() === "",
    operand: path.slice(closed!.start, start - 1),
  };
}

/** Structure of what a group or call like `rpy(/a.q)` gives; a number if not known */
export function groupStructure(
  operand: string,
  topicsByName: ReadonlyMap<string, Topic>,
  structures: Record<string, MessagePathStructureItemMessage>,
): MessagePathStructureItem {
  const path = parseMessagePath(operand);
  if (!path) {
    return FLOAT64_STRUCTURE;
  }
  const checked = checkExpressionPath(path, topicsByName, structures);
  if (checked) {
    return "structure" in checked ? checked.structure : FLOAT64_STRUCTURE;
  }
  const schemaName = topicsByName.get(path.topicName)?.schemaName;
  const { valid, structureItem } = traverseStructure(
    schemaName != undefined ? structures[schemaName] : undefined,
    path.messagePath,
  );
  return (valid ? structureItem : undefined) ?? FLOAT64_STRUCTURE;
}

function scanOperands(path: string): {
  start: number;
  /** What closes the open groups, calls and lists, innermost first */
  closing: string;
  /** The group or call closed last */
  closed?: SourceRange;
} {
  let start = 0;
  // Where open groups `(`, calls like `hypot(` and lists `[` start, and what closes them
  const groups: { start: number; close: ")" | "]" }[] = [];
  let closed: SourceRange | undefined;
  let quote: string | undefined;
  let nesting = 0; // indexes, braces and modifier arguments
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
    } else if (char === "{") {
      nesting++;
    } else if (char === "}") {
      nesting = Math.max(0, nesting - 1);
    } else if (char === "(" || char === "[") {
      // A call starts an operand: `hypot(`. Modifier arguments and indexes follow one: `.mul(`, `x[`
      const name = char === "(" ? /^[a-zA-Z_]\w*$/.exec(path.slice(start, i))?.[0] : undefined;
      if (nesting > 0 || (start !== i && name == undefined)) {
        nesting++;
      } else {
        groups.push({ start, close: char === "(" ? ")" : "]" });
        start = i + 1;
      }
    } else if (char === ")" || char === "]") {
      if (nesting > 0) {
        nesting--;
      } else {
        closed = { start: groups.pop()?.start ?? 0, end: i + 1 };
      }
    } else if ((char === " " || char === ",") && nesting === 0) {
      start = i + 1;
    }
  }
  const closing = groups
    .map(({ close }) => close)
    .reverse()
    .join("");
  return { start, closing, closed };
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
  path: MessagePath,
  topicsByName: ReadonlyMap<string, Topic>,
  structures: Record<string, MessagePathStructureItem>,
): MessagePathProblem | undefined {
  for (const part of flatParts(path)) {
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
  // Functions can take messages: `array(/a.items[:]{x>1}).length()`, `rpy(/a.orientation).yaw`
  const taken = new Set<MessagePathExpression>();
  if (path.messagePath.length > 1) {
    taken.add(part.expression);
  }
  for (const node of expressionNodes(part.expression)) {
    if (node.kind === "call") {
      node.args.forEach((arg) => taken.add(arg));
    } else if (node.kind === "array" && taken.has(node)) {
      node.items.forEach((item) => taken.add(item));
    } else if (node.kind === "modified" && (node.modifiers.length > 0 || taken.has(node))) {
      taken.add(node.expression);
    }
  }
  const elements = new Map<MessagePathExpression, MessagePathStructureItem>();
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
    if (element.structureType !== "primitive" && !taken.has(operand)) {
      return {
        problem: { message: `${name} is not a number, string or boolean; pick a field`, loc },
      };
    }
    elements.set(operand, element);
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
      givesSeveral(structures[topic.schemaName], operand.messagePath)
    ) {
      arrays.add(operand);
    }
  }
  const elementOf = (operand: MessagePathExpression) => elements.get(operand);
  const result = expressionPathStructure(path, (operand) => arrays.has(operand), elementOf);
  if ("structure" in result) {
    return { ...result, unchecked };
  }
  // The missing field may be an array, which more modifiers fit; what is wrong then is always wrong
  const ofArray = expressionPathStructure(
    path,
    (operand) => arrays.has(operand) || maybeArrays.has(operand),
    elementOf,
  );
  if ("structure" in ofArray) {
    return { ...ofArray, unchecked };
  }
  const { problem } = ofArray;
  const isProblem = (other: MessagePathPart): other is MessagePathModifier =>
    other.type === "modifier" && other.loc === problem.loc;
  const outer = path.messagePath.find(isProblem);
  const inner = [...expressionNodes(part.expression)].find(
    (node) => node.kind === "modified" && node.modifiers.some(isProblem),
  );
  const modifier =
    outer ?? (inner?.kind === "modified" ? inner.modifiers.find(isProblem) : undefined);
  if (!modifier) {
    return ofArray;
  }
  const operand = outer || inner?.kind !== "modified" ? part.expression : inner.expression;
  const fix = modifierFix(modifier, FLOAT64_STRUCTURE, outer ? options : NO_STREAM);
  return {
    problem: {
      ...problem,
      message: unfinishedModifierText(modifier) ?? problem.message,
      // After a slice, `.@mean` takes all values and `.mean()` each of them
      fix: modifier.isCall !== true && isSelection(operand) ? fix?.replace(/^\.(?!@)/, ".@") : fix,
    },
  };
}
