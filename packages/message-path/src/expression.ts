// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { STAMP_FIELDS } from "./delay";
import {
  combineTruths,
  comparisonsTruth,
  compareValues,
  filterComparisons,
  nullTruth,
  truth,
  type GetField,
} from "./filterMatches";
import { enterMessage } from "./frames";
import { SEVERAL_VALUES } from "./functions";
import {
  applyFunction,
  applyModifier,
  BOOL_STRUCTURE,
  DELAY,
  fitsEach,
  FLOAT64_STRUCTURE,
  IN_FRAME,
  isArrayReducer,
  isListFunction,
  isTopicArg,
  modifierResultStructure,
  ReceiveTime,
  resultOfList,
  ResolveTopicArg,
  MAX_AGE,
  STRING_STRUCTURE,
} from "./modifiers";
import {
  expressionParts,
  expressionPaths,
  filterOfExpression,
  filterToExpression,
  flatParts,
  isCondition,
  isTest,
  mapExpression,
} from "./parseMessagePath";
// Expressions read points, and filters of points have expressions: both only when they run
import {
  messageField,
  POINT_CLOUD_FIELDS,
  pointSelection,
  POINTS,
  PointSelection,
  sliceIndexRange,
  // eslint-disable-next-line import/no-cycle
} from "./points";
import {
  MessagePath,
  MessagePathBinaryOperator,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathPart,
  MessagePathProblem,
  MessagePathStep,
  MessagePathStructureItem,
  MessagePathTopicArg,
} from "./types";
import { isArrayLike, toNumber } from "./values";

const COMPARISONS: ReadonlySet<MessagePathBinaryOperator> = new Set([
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
]);

/**
 * Structure of each value an expression yields: a comparison, `not`, `and` and `or` yield booleans,
 * the rest numbers.
 */
export function expressionResultStructure(
  expression: MessagePathExpression,
): MessagePathStructureItem {
  if (
    (expression.kind === "binary" &&
      (COMPARISONS.has(expression.op) || expression.op === "and" || expression.op === "or")) ||
    (expression.kind === "unary" && expression.op === "not")
  ) {
    return BOOL_STRUCTURE;
  }
  if (expression.kind === "literal") {
    return typeof expression.value === "string"
      ? STRING_STRUCTURE
      : typeof expression.value === "boolean"
        ? BOOL_STRUCTURE
        : FLOAT64_STRUCTURE;
  }
  const structure = nodeStructure(expression, () => false);
  return "structure" in structure ? elementOf(structure.structure) : FLOAT64_STRUCTURE;
}

const elementOf = (item: MessagePathStructureItem) =>
  item.structureType === "array" ? item.next : item;

/**
 * Structure of each item of a path that starts with an expression, after the modifiers in and
 * after it, or why a modifier does not fit, e.g. `.@length` on a number. `isArray`: whether the
 * expression gives an array, which only the schema tells.
 */
export function expressionPathStructure(
  path: { readonly messagePath: readonly MessagePathPart[] },
  isArray: (operand: MessagePathExpression) => boolean,
  /** What an operand reads, each element of an array; a number if not known */
  elementOfOperand?: (operand: MessagePathExpression) => MessagePathStructureItem | undefined,
): { structure: MessagePathStructureItem } | { problem: MessagePathProblem } {
  const [first, ...steps] = path.messagePath;
  if (first?.type !== "expression") {
    return { problem: { message: "Not an expression" } };
  }
  const inner = nodeStructure(first.expression, isArray, elementOfOperand);
  if ("problem" in inner) {
    return inner;
  }
  const checked = structureAfterSteps(steps, inner.structure, isEachOf(first.expression, inner));
  // An array of calculated values gives one item per element
  return "structure" in checked && !givesOneValue(withSteps(first.expression, steps))
    ? { structure: elementOf(checked.structure) }
    : checked;
}

/**
 * Whether `node` has one value for each element that a slice like `[:]` selects. Functions written
 * as calls then take each of them, or all if they don't fit one (`isListFunction`), which leaves one
 * value although this is true. `array(…)` makes them one value.
 */
export function isSelection(node: MessagePathExpression): boolean {
  switch (node.kind) {
    case "literal":
    case "variable":
    case "array":
      return false;
    case "path":
      return node.messagePath.some(isRange);
    case "unary":
      return isSelection(node.operand);
    case "binary":
      return isSelection(node.left) || isSelection(node.right);
    case "call":
      return node.name !== "array" && node.args.some(isSelection);
    case "modified":
      return (
        node.modifiers.some(isRange) ||
        (isSelection(node.expression) &&
          // `.@max` takes all values, unlike `.max()`
          !node.modifiers.some(
            (step) =>
              step.type === "modifier" &&
              step.isCall !== true &&
              modifierResultStructure(step, arrayOf(FLOAT64_STRUCTURE))?.structureType !== "array",
          ))
      );
  }
}

/** Whether an array that `node` gives is one value, like an array field, not one per element */
function givesOneValue(node: MessagePathExpression): boolean {
  return (
    !isSelection(node) &&
    (node.kind === "array" ||
      node.kind === "call" ||
      (node.kind === "modified" &&
        (givesOneValue(node.expression) ||
          node.modifiers.some((step) => step.type === "modifier" && step.isCall === true))))
  );
}

/** `expression` and what follows it in its path as one node */
const withSteps = (
  expression: MessagePathExpression,
  steps: readonly MessagePathPart[],
): MessagePathExpression =>
  steps.length > 0
    ? { kind: "modified", expression, modifiers: steps as MessagePathStep[], end: 0 }
    : expression;

/** Whether `node` of this structure still has one value for each selected element */
const isEachOf = (
  node: MessagePathExpression,
  { structure }: { structure: MessagePathStructureItem },
) => isSelection(node) && structure.structureType === "array";

type Checked = { structure: MessagePathStructureItem } | { problem: MessagePathProblem };

/** Structure of what `node` gives, an array for the values of a slice, or why it gives nothing */
function nodeStructure(
  node: MessagePathExpression,
  isArray: (operand: MessagePathExpression) => boolean,
  elementOfOperand?: (operand: MessagePathExpression) => MessagePathStructureItem | undefined,
): Checked {
  const check = (each: MessagePathExpression) => nodeStructure(each, isArray, elementOfOperand);
  const isList = (each: Checked) => "structure" in each && each.structure.structureType === "array";
  const like = (operands: readonly Checked[], element: MessagePathStructureItem): Checked =>
    operands.find((each) => "problem" in each) ?? {
      structure: operands.some(isList) ? arrayOf(element) : element,
    };
  switch (node.kind) {
    case "literal":
      return {
        structure:
          typeof node.value === "string"
            ? STRING_STRUCTURE
            : typeof node.value === "boolean"
              ? BOOL_STRUCTURE
              : FLOAT64_STRUCTURE,
      };
    case "variable":
      return { structure: FLOAT64_STRUCTURE };
    case "path": {
      const element = elementOfOperand?.(node) ?? FLOAT64_STRUCTURE;
      return { structure: isArray(node) ? arrayOf(element) : element };
    }
    case "unary":
      return like([check(node.operand)], node.op === "not" ? BOOL_STRUCTURE : FLOAT64_STRUCTURE);
    case "binary":
      return like(
        [check(node.left), check(node.right)],
        isCondition(node) ? BOOL_STRUCTURE : FLOAT64_STRUCTURE,
      );
    case "array": {
      const items = node.items.map(check);
      const [first] = items;
      const next = first && "structure" in first ? first.structure : FLOAT64_STRUCTURE;
      return items.find((each) => "problem" in each) ?? { structure: arrayOf(next) };
    }
    case "call": {
      const args = node.args.map(check);
      const [first] = args;
      if (node.name === "array" && first && "structure" in first && args.length === 1) {
        return { structure: arrayOf(elementOf(first.structure)) };
      }
      const problem = args.find((each) => "problem" in each);
      if (problem) {
        return problem;
      }
      const several = Object.hasOwn(SEVERAL_VALUES, node.name);
      const [min, max] = node.name === "hypot" ? [2, 3] : [2, node.name === "atan2" ? 2 : Infinity];
      if (several && args.length >= min && args.length <= max) {
        return like(args, node.name === "concat" ? STRING_STRUCTURE : FLOAT64_STRUCTURE);
      }
      if (!several && node.name !== "array" && first && "structure" in first) {
        const isEach = isEachOf(node.args[0]!, first);
        const result = modifierResultStructure(
          { name: node.name, args: args.slice(1).map(() => 0) },
          isEach ? elementOf(first.structure) : first.structure,
        );
        if (result) {
          return { structure: isEach ? arrayOf(result) : result };
        }
      }
      const message = `${node.name}() is unknown or does not fit what it is given`;
      return { problem: { message, loc: node.loc } };
    }
    case "modified": {
      const inner = check(node.expression);
      return "problem" in inner
        ? inner
        : structureAfterSteps(node.modifiers, inner.structure, isEachOf(node.expression, inner));
    }
  }
}

function arrayOf(next: MessagePathStructureItem): MessagePathStructureItem {
  return { structureType: "array", next, datatype: "" };
}

/**
 * Structure after `steps` from `input`, or which of them does not fit. `isEach`: `input` is an array
 * of the values a slice selects.
 */
function structureAfterSteps(
  steps: readonly MessagePathPart[],
  input: MessagePathStructureItem,
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  isEach: boolean,
): Checked {
  let isSelected = isEach;
  let item = input;
  for (const step of steps) {
    const ofAll =
      isSelected && isListFunction(step) && !modifierResultStructure(step, elementOf(item))
        ? resultOfList(step, elementOf(item))
        : undefined;
    const isWhole =
      !isSelected || ofAll != undefined || (step.type === "modifier" && step.isCall !== true);
    const from = isWhole ? item : elementOf(item);
    let next: MessagePathStructureItem | undefined;
    switch (step.type) {
      case "modifier":
        next = modifierResultStructure(step, from);
        break;
      case "name":
        next = from.structureType === "message" ? from.nextByName[step.name] : undefined;
        break;
      case "slice":
        next =
          from.structureType !== "array"
            ? undefined
            : isRange(step) && !isSelected
              ? arrayOf(from.next)
              : from.next;
        isSelected ||= isRange(step);
        break;
      case "filter":
        next = from;
        break;
      case "expression":
        break;
    }
    if (!next) {
      const isCall = step.type === "modifier" && step.isCall === true;
      const what =
        from.structureType === "array"
          ? "an array"
          : from.structureType === "message"
            ? "a message"
            : from.primitiveType === "string"
              ? "text"
              : from.primitiveType === "bool"
                ? "true or false"
                : "a number";
      const hint =
        isCall && isSelected && modifierResultStructure(step, item)
          ? `. For all values at once, write array(…).${step.repr}`
          : "";
      const message =
        step.type === "modifier"
          ? `${isCall ? "." : ".@"}${step.repr} is unknown or does not fit ${what}${hint}`
          : step.type === "name"
            ? `There is no ${step.repr} in ${what}`
            : `An index does not fit ${what}`;
      return { problem: { message, loc: step.loc } };
    }
    if (isWhole) {
      item = next;
      isSelected &&= next.structureType === "array";
    } else {
      item = arrayOf(next);
    }
  }
  return { structure: item };
}

/** Whether there is a `.@in("map")` in `parts` */
function usesFrames(parts: readonly MessagePathPart[]): boolean {
  return parts.some((part) => {
    if (part.type === "filter") {
      const steps = filterComparisons(part).flatMap(({ modifiers = [] }) => modifiers);
      return usesFrames([...steps, ...(part.expression ? expressionParts(part.expression) : [])]);
    }
    return part.type === "expression"
      ? usesFrames(expressionParts(part.expression))
      : part.type === "modifier" && part.name === IN_FRAME;
  });
}

/**
 * Fields of the message `path` reads at the top level, e.g. `["a", "b"]` for `/t.a.x` with a filter
 * on `b` or for `/t.a.x - /t.b`. Undefined if it reads the whole message (it, or an operand, has no
 * field or starts with a modifier).
 */
export function topLevelFields(
  path: Pick<MessagePath, "topicName" | "messagePath">,
): string[] | undefined {
  const fields = new Set<string>();
  const addField = (name: string) => {
    fields.add(name);
    if (name === POINTS) {
      for (const field of POINT_CLOUD_FIELDS) {
        fields.add(field);
      }
    }
  };
  /** Whether only fields are read, not the whole message */
  const visitParts = (parts: readonly MessagePathPart[]): boolean => {
    for (const part of parts) {
      if (part.type === "filter") {
        if (part.expression) {
          for (const { topicName, messagePath } of expressionPaths(part.expression)) {
            if (topicName === "" && !visitParts(messagePath)) {
              return false;
            }
          }
          continue;
        }
        for (const comparison of filterComparisons(part)) {
          if (comparison.path[0] != undefined) {
            addField(comparison.path[0]);
          } else if (comparison.modifiers) {
            return false;
          }
        }
      } else if (part.type === "name") {
        addField(part.name);
        return true;
      } else if (part.type === "modifier" && part.name === DELAY) {
        for (const field of STAMP_FIELDS) {
          fields.add(field);
        }
        return true;
      } else {
        return part.type === "expression" && visit(part.expression);
      }
    }
    return false;
  };
  const visit = (node: MessagePathExpression): boolean => {
    switch (node.kind) {
      case "path":
        return node.topicName !== path.topicName || visitParts(node.messagePath);
      case "unary":
        return visit(node.operand);
      case "binary":
        return visit(node.left) && visit(node.right);
      case "call":
        return node.args.every(visit);
      case "array":
        return node.items.every(visit);
      case "modified": {
        // `(/t).@delay` reads only the stamp, like `/t.@delay`
        const { expression: inner, modifiers } = node;
        if (inner.kind === "path" && inner.messagePath.length === 0) {
          return inner.topicName !== path.topicName || visitParts(modifiers);
        }
        return visit(inner);
      }
      case "literal":
      case "variable":
        return true;
    }
  };
  // `.@in("map")` also reads the frame and time
  return !usesFrames(path.messagePath) && visitParts(path.messagePath) ? [...fields] : undefined;
}

/** Plain fields of other topics an expression on `topicName` reads, e.g. `/b.x` in `/a.x - /b.x` */
export function expressionTopicArgs(
  expression: MessagePathExpression,
  topicName: string,
): Readonly<MessagePathTopicArg>[] {
  const operands = [...expressionPaths(expression)]
    .filter((path) => path.topicName !== topicName)
    .map((path) => ({ topicName: path.topicName, path: topicArgPath(path.messagePath) }));
  return [...operands, ...expressionParts(expression).flatMap(modifierTopicArgs)];
}

/**
 * Fields of other topics read by `path`, e.g. `/b.data` in `/a.data.@sub(/b.data)` or in
 * `/a.data - /b.data`. Modifiers after a time-series modifier are computed across samples, where no
 * message is there to pair with.
 */
export function topicArgsOf(
  path: Pick<MessagePath, "topicName" | "messagePath">,
): Readonly<MessagePathTopicArg>[] {
  return path.messagePath.flatMap((part) =>
    part.type === "expression"
      ? expressionTopicArgs(part.expression, path.topicName)
      : modifierTopicArgs(part),
  );
}

function modifierTopicArgs(part: MessagePathPart): Readonly<MessagePathTopicArg>[] {
  return part.type === "modifier" ? part.args.filter(isTopicArg) : [];
}

/**
 * The most seconds a value from another topic may be older than the message it is paired with, from
 * `.@max_age(0.5)` anywhere in the path; undefined for no limit. NaN (an unset variable) lets no
 * value through.
 */
export function topicArgMaxAge(
  path: Pick<MessagePath, "messagePath" | "modifiersAfter">,
): number | undefined {
  let maxAge: number | undefined;
  for (const part of flatParts(path)) {
    if (part.type === "modifier" && part.name === MAX_AGE && part.args.length === 1) {
      const limit = typeof part.args[0] === "number" ? part.args[0] : Number.NaN;
      maxAge = Math.min(maxAge ?? Infinity, limit);
    }
  }
  return maxAge;
}

/** Field names and single indexes of a path on another topic, see `expressionProblem` */
function topicArgPath(parts: readonly MessagePathPart[]): (string | number)[] {
  return parts.map((part) =>
    part.type === "name"
      ? part.name
      : part.type === "slice" && typeof part.start === "number"
        ? part.start
        : "",
  );
}

type Evaluate = (
  message: unknown,
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
) => unknown;

/** A slice that can select more than one element, e.g. `[:]` but not `[0]` */
export function isRange(part: MessagePathPart): boolean {
  return part.type === "slice" && part.start !== part.end;
}

/**
 * The points a slice at `parts[index]` and the filters after it select, and the part after them.
 * Undefined if `value` is not the points of a cloud.
 */
export function selectPoints(
  value: unknown,
  parts: readonly MessagePathPart[],
  index: number,
): { selection: PointSelection; next: number } | undefined {
  const points = pointSelection(value);
  const slice = parts[index];
  if (!points || slice?.type !== "slice") {
    return undefined;
  }
  const { start, end } = slice;
  if (typeof start === "object" || typeof end === "object") {
    throw new Error("Variables in slices are not supported");
  }
  const filters: MessagePathFilter[] = [];
  let next = index + 1;
  for (let part = parts[next]; part?.type === "filter"; part = parts[++next]) {
    filters.push(part);
  }
  const { first, last } = sliceIndexRange(start, end, points.length);
  return { selection: points.select(first, last, filters), next };
}

/** The numbers of a path that ends in a field of points, or its points; the fast way to all */
function pointValues(
  message: unknown,
  parts: readonly MessagePathPart[],
): ArrayLike<unknown> | undefined {
  let current = message;
  for (let i = 0; i < parts.length && typeof current === "object" && current != undefined; i++) {
    const part = parts[i]!;
    if (part.type === "name") {
      current = messageField(current, part.name);
      continue;
    }
    const selected = isRange(part) ? selectPoints(current, parts, i) : undefined;
    const field = selected && parts[selected.next];
    if (selected && field == undefined) {
      return selected.selection.list();
    }
    return field?.type === "name" && selected?.next === parts.length - 1
      ? selected.selection.numbers(field.name)
      : undefined;
  }
  return undefined;
}

/**
 * Follow `parts` from `value`; values of a range slice are pushed to `out`. For an operand, `missing`
 * elements are kept as undefined, so the others line up with those of the other operand.
 */
function walk(
  value: unknown,
  allParts: readonly MessagePathPart[],
  index: number,
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
  out: unknown[] | undefined,
  missing: "keep" | "drop",
): unknown {
  let current = value;
  let parts = allParts;
  for (let i = index; i < parts.length; i++) {
    const part = parts[i]!;
    // `null` as text is empty, a missing field is not
    // eslint-disable-next-line @digitalis/strict-equality
    const isNullText = current === null && part.type === "modifier" && part.name === "string";
    if (current == undefined && !isNullText) {
      if (missing === "keep" && !selectsLater(parts, i)) {
        out?.push(undefined);
      }
      return undefined;
    }
    switch (part.type) {
      case "name":
        if (typeof current === "object" && current != undefined) {
          current = messageField(current, part.name);
          break;
        }
        // Not e.g. the `length` of a string
        if (missing === "drop") {
          return undefined;
        }
        current = undefined;
        break;
      case "filter":
        if (!filterMatches(part, current, messageField)) {
          return undefined;
        }
        break;
      case "modifier":
        current = applyModifier(current, part, resolveTopicArg, receiveTime);
        if (current == undefined && missing === "drop") {
          return undefined;
        }
        break;
      case "slice": {
        const { start, end } = part;
        if (!isArrayLike(current)) {
          // Goes on as a missing value
          current = undefined;
          i--;
          break;
        }
        if (typeof start === "object" || typeof end === "object") {
          throw new Error("Variables in slices are not supported");
        }
        const { first, last } = sliceIndexRange(start, end, current.length);
        const element =
          start === end && filtersReadAllPoints(parts, i + 1)
            ? selectPoints(current, parts, i)
            : undefined;
        if (element) {
          if (element.selection.length === 0) {
            return undefined;
          }
          current = element.selection.list()[0];
          i = element.next - 1;
          break;
        }
        if (!pointSelection(current)) {
          parts = withListValues(parts, i + 1, current);
        }
        if (start === end) {
          if (first !== last && missing === "drop") {
            return undefined;
          }
          current = first === last ? current[first] : undefined;
          break;
        }
        const selected = selectPoints(current, parts, i);
        if (selected) {
          walkPoints(
            selected.selection,
            parts,
            selected.next,
            resolveTopicArg,
            receiveTime,
            out,
            missing,
          );
          return undefined;
        }
        for (let k = first; k <= last; k++) {
          walk(current[k], parts, i + 1, resolveTopicArg, receiveTime, out, missing);
        }
        return undefined;
      }
      case "expression":
        return undefined;
    }
  }
  out?.push(current);
  return current;
}

/** Whether a filter or slice from `index` on selects, which leaves out a missing value */
function selectsLater(parts: readonly MessagePathPart[], index: number): boolean {
  return parts.some((part, i) => i >= index && (part.type === "filter" || isRange(part)));
}

/** Whether a filter from `index` on can use the numbers of all points: `points[5]{t - t.@min<9}` */
function filtersReadAllPoints(parts: readonly MessagePathPart[], index: number): boolean {
  for (let i = index; ; i++) {
    const part = parts[i];
    if (part?.type !== "filter") {
      return false;
    }
    if (
      part.expression ||
      filterComparisons(part).some(({ modifiers = [] }) => modifiers.some(isArrayReducer))
    ) {
      return true;
    }
  }
}

/** Goes on with `walk` at `parts[index]` from each point */
function walkPoints(
  selection: PointSelection,
  parts: readonly MessagePathPart[],
  index: number,
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
  out: unknown[] | undefined,
  missing: "keep" | "drop",
): void {
  const part = parts[index];
  // Reading one field of all points needs no objects
  const numbers = part?.type === "name" ? selection.numbers(part.name) : undefined;
  const values = numbers ?? selection.list();
  const next = numbers ? index + 1 : index;
  // eslint-disable-next-line @typescript-eslint/prefer-for-of
  for (let i = 0; i < values.length; i++) {
    walk(values[i], parts, next, resolveTopicArg, receiveTime, out, missing);
  }
}

const LIMIT_64 = 1n << 64n;

/** Whether integer math on `x` stays cheap: at most 64 bits, as int64 and uint64 fields are */
function fits64(x: bigint): boolean {
  return x < LIMIT_64 && x > -LIMIT_64;
}

/**
 * `+ - * % **` stay exact on two integers of at most 64 bits; anything bigger or with a float
 * becomes a float. That bounds the work: a layout can't make huge integers grow per message.
 */
function arithmetic(op: MessagePathBinaryOperator, a: unknown, b: unknown): unknown {
  if (typeof a === "bigint" && typeof b === "bigint" && op !== "/" && fits64(a) && fits64(b)) {
    switch (op) {
      case "+":
        return a + b;
      case "-":
        return a - b;
      case "*":
        return a * b;
      case "%": {
        if (b === 0n) {
          return undefined;
        }
        const r = a % b;
        return r !== 0n && r < 0n !== b < 0n ? r + b : r;
      }
      case "**":
        // Exact up to exponent 64, at most 4096 bits; beyond that BigInt can throw RangeError
        return b < 0n || b > 64n ? Number(a) ** Number(b) : a ** b;
    }
  }
  const x = toNumber(a);
  const y = toNumber(b);
  if (x == undefined || y == undefined) {
    return undefined;
  }
  switch (op) {
    case "+":
      return x + y;
    case "-":
      return x - y;
    case "*":
      return x * y;
    case "/":
      return x / y;
    case "%": {
      // Takes the sign of the divisor, so angles wrap into [0, 360): `-30 % 360` is 330. Adding
      // the divisor only when needed keeps small remainders of huge divisors exact.
      const r = x % y;
      return r !== 0 && r < 0 !== y < 0 ? r + y : r;
    }
    case "**":
      return x ** y;
  }
  return undefined;
}

/**
 * `a op b`, exact for a 64-bit integer field and a field of fewer bits, which arrives as a number.
 * `isField`: the operands are no numbers written with decimals, divided or the like.
 */
function fieldArithmetic(op: MessagePathBinaryOperator, a: unknown, b: unknown): unknown {
  return typeof a === "bigint" && Number.isSafeInteger(b)
    ? arithmetic(op, a, BigInt(b as number))
    : typeof b === "bigint" && Number.isSafeInteger(a)
      ? arithmetic(op, BigInt(a as number), b)
      : arithmetic(op, a, b);
}

/** Whether `node` is a field, or only adds, subtracts and multiplies fields and whole numbers */
function isOfFields(node: MessagePathExpression): boolean {
  switch (node.kind) {
    case "path":
      return node.messagePath.every((part) => part.type !== "modifier");
    case "literal":
      return typeof node.value === "bigint";
    case "binary":
      return ["+", "-", "*", "%"].includes(node.op) && [node.left, node.right].every(isOfFields);
    case "unary":
      return node.op !== "not" && isOfFields(node.operand);
    case "modified":
      return node.modifiers.length === 0 && isOfFields(node.expression);
    case "variable":
    case "call":
    case "array":
      return false;
  }
}

function binary(op: MessagePathBinaryOperator, a: unknown, b: unknown): unknown {
  if (op === "and" || op === "or") {
    // One side can decide without the other: `false and …` is false
    const [x, y] = [truth(a), truth(b)];
    const deciding = op === "or";
    return x === deciding || y === deciding
      ? deciding
      : x == undefined || y == undefined
        ? undefined
        : !deciding;
  }
  if (!COMPARISONS.has(op)) {
    return arithmetic(op, a, b);
  }
  const isFinite = (x: unknown) => typeof x !== "number" || Number.isFinite(x);
  return op === "==" || op === "!=" || (isFinite(a) && isFinite(b))
    ? compareValues(op, a, b)
    : undefined;
}

/**
 * Whether `value` is missing (`== null`) or present (`!= null`), for each of the values a slice
 * selects (`isEach`)
 */
// eslint-disable-next-line @digitalis/no-boolean-parameters
function nullCheck(value: unknown, op: MessagePathBinaryOperator, isEach: boolean): unknown {
  const isMissing = op === "==";
  return isEach && isArrayLike(value)
    ? Array.from(value, (x) => (x == undefined) === isMissing)
    : (value == undefined) === isMissing;
}

/**
 * Apply `fn` to scalars, or element-wise when either side is an array (a scalar applies to each).
 * Only with `takesMissing` also if one of them is missing.
 */
function elementWise(
  a: unknown,
  b: unknown,
  fn: (x: unknown, y: unknown) => unknown,
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  takesMissing = false,
): unknown {
  const aArray = isArrayLike(a);
  const bArray = isArrayLike(b);
  if (!aArray && !bArray) {
    return !takesMissing && (a == undefined || b == undefined) ? undefined : fn(a, b);
  }
  if (aArray && bArray && a.length !== b.length) {
    return undefined;
  }
  const length = aArray ? a.length : (b as ArrayLike<unknown>).length;
  const result = new Array<unknown>(length);
  for (let i = 0; i < length; i++) {
    const x = aArray ? a[i] : a;
    const y = bArray ? b[i] : b;
    result[i] = !takesMissing && (x == undefined || y == undefined) ? undefined : fn(x, y);
  }
  return result;
}

function negate(value: unknown): unknown {
  if (typeof value === "bigint") {
    return -value;
  }
  const x = toNumber(value);
  return x == undefined ? undefined : -x;
}

function compileNode(node: MessagePathExpression, topicName: string): Evaluate {
  switch (node.kind) {
    case "literal": {
      const { value } = node;
      return () => value;
    }
    case "variable":
      // Variables are filled in before evaluation
      return () => undefined;
    case "path": {
      const parts = node.messagePath;
      if (node.topicName !== topicName) {
        const arg: MessagePathTopicArg = {
          topicName: node.topicName,
          path: topicArgPath(parts),
        };
        return (_message, resolveTopicArg) => resolveTopicArg?.(arg);
      }
      if (parts.some(isRange)) {
        const index = listFunctionIndex(parts);
        if (index >= 0) {
          const list = { ...node, messagePath: parts.slice(0, index) };
          return compileListFunction(list, parts.slice(index), topicName, "path");
        }
        return (message, resolveTopicArg, receiveTime) => {
          const points = pointValues(message, parts);
          if (points) {
            return points;
          }
          const out: unknown[] = [];
          walk(message, parts, 0, resolveTopicArg, receiveTime, out, "keep");
          return out;
        };
      }
      return (message, resolveTopicArg, receiveTime) =>
        walk(message, parts, 0, resolveTopicArg, receiveTime, undefined, "keep");
    }
    case "unary": {
      const operand = compileNode(node.operand, topicName);
      if (node.op === "not") {
        const not = (x: unknown) => {
          const t = truth(x);
          return t == undefined ? undefined : !t;
        };
        return (message, resolveTopicArg, receiveTime) => {
          const value = operand(message, resolveTopicArg, receiveTime);
          return isArrayLike(value) ? Array.from(value, not) : not(value);
        };
      }
      if (node.op === "+") {
        return (message, resolveTopicArg, receiveTime) => {
          const value = operand(message, resolveTopicArg, receiveTime);
          return isArrayLike(value) ? Array.from(value, toNumber) : toNumber(value);
        };
      }
      return (message, resolveTopicArg, receiveTime) => {
        const value = operand(message, resolveTopicArg, receiveTime);
        return isArrayLike(value) ? Array.from(value, negate) : negate(value);
      };
    }
    case "binary": {
      const { op } = node;
      const left = compileNode(node.left, topicName);
      const right = compileNode(node.right, topicName);
      // `x == null` is true when `x` is missing, `x != null` when it is present
      const checked = [node.left, node.right].findIndex(
        // eslint-disable-next-line @digitalis/strict-equality
        (each) => each.kind === "literal" && each.value === null,
      );
      if (checked >= 0 && (op === "==" || op === "!=")) {
        const [other, operand] = checked === 0 ? [right, node.right] : [left, node.left];
        const isEach = isSelection(operand);
        return (message, resolveTopicArg, receiveTime) =>
          nullCheck(other(message, resolveTopicArg, receiveTime), op, isEach);
      }
      const isExact =
        !isCondition(node) &&
        [node.left, node.right].every((each) => isOfFields(each) && each.kind !== "literal");
      const fn = (x: unknown, y: unknown) =>
        isExact ? fieldArithmetic(op, x, y) : binary(op, x, y);
      const takesMissing = op === "and" || op === "or";
      return (message, resolveTopicArg, receiveTime) =>
        elementWise(
          left(message, resolveTopicArg, receiveTime),
          right(message, resolveTopicArg, receiveTime),
          fn,
          takesMissing,
        );
    }
    case "array": {
      const items = node.items.map((item) => compileNode(item, topicName));
      return (message, resolveTopicArg, receiveTime) =>
        items.map((item) => item(message, resolveTopicArg, receiveTime));
    }
    case "call":
      return compileCall(node, topicName);
    case "modified": {
      const { modifiers } = node;
      const index = modifiers.map(mayTakeAll).lastIndexOf(true);
      const list = withSteps(node.expression, modifiers.slice(0, Math.max(index, 0)));
      if (index >= 0 && isSelection(list)) {
        return compileListFunction(list, modifiers.slice(index), topicName, "group");
      }
      const inner = compileNode(node.expression, topicName);
      const isEach = isSelection(node.expression);
      return (message, resolveTopicArg, receiveTime) =>
        afterSteps(
          inner(message, resolveTopicArg, receiveTime),
          modifiers,
          isEach,
          resolveTopicArg,
          receiveTime,
        );
    }
  }
}

/** Whether `part` may take all values of the slice before it */
const mayTakeAll = (part: MessagePathPart) => isListFunction(part) && part.takesEach !== true;

/** Where the last function in `parts` is that may take all values of the slice before it, or -1 */
function listFunctionIndex(parts: readonly MessagePathPart[]): number {
  const index = parts.map(mayTakeAll).lastIndexOf(true);
  return parts.slice(0, index + 1).some(isRange) ? index : -1;
}

/**
 * `list` after `steps`, the first of which takes each of its values or, if it does not fit them,
 * all: `names[:].length()` counts the letters of each name, `objects[:].length()` the objects.
 */
function compileListFunction(
  list: MessagePathExpression,
  steps: readonly MessagePathPart[],
  topicName: string,
  after: "path" | "group",
): Evaluate {
  const values = compileNode(list, topicName);
  const hasList = compileHasList(list, topicName);
  // What the filters leave out tells what was selected from
  const unfiltered = expressionParts(list).some((part) => part.type === "filter")
    ? compileNode(mapExpression(list, withoutFilters), topicName)
    : undefined;
  const fn = steps[0] as MessagePathModifier;
  return (...args) => {
    const [, resolveTopicArg, receiveTime] = args;
    const result = values(...args);
    let isEach = !isArrayLike(result) || (fn.takesEach ?? false);
    if (isArrayLike(result) && fn.takesEach == undefined) {
      // Without any value it is not known what they would be, so there is no result
      isEach = fitsAny(fn, result) ?? fitsAny(fn, unfiltered?.(...args)) ?? true;
    }
    if (isEach && after === "path" && isArrayLike(result)) {
      // In a path, also older spellings like `.@string` take each value, in a group the whole slice
      const out: unknown[] = [];
      for (const each of Array.from(result)) {
        walk(each, steps, 0, resolveTopicArg, receiveTime, out, "keep");
      }
      return out;
    }
    return afterSteps(
      isEach ? result : collected(result as ArrayLike<unknown>, () => hasList?.(...args) !== false),
      steps,
      isEach,
      resolveTopicArg,
      receiveTime,
    );
  };
}

function withoutFilters(node: MessagePathExpression): MessagePathExpression {
  const isKept = (part: MessagePathPart) => part.type !== "filter";
  switch (node.kind) {
    case "path":
      return { ...node, messagePath: node.messagePath.filter(isKept) };
    case "modified":
      return { ...node, modifiers: node.modifiers.filter(isKept) };
    default:
      return node;
  }
}

/** Whether `fn` takes one of `values` by itself, or undefined if there is none to tell */
function fitsAny(fn: MessagePathModifier, values: unknown): boolean | undefined {
  if (!isArrayLike(values)) {
    return undefined;
  }
  if (ArrayBuffer.isView(values)) {
    return fitsEach(fn, 0);
  }
  if (pointSelection(values)) {
    return fitsEach(fn, values[0] ?? { x: 0, y: 0, z: 0 });
  }
  let result: boolean | undefined;
  // An ArrayLike has no iterator
  // eslint-disable-next-line @typescript-eslint/prefer-for-of
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value != undefined) {
      if (fitsEach(fn, value)) {
        return true;
      }
      result = false;
    }
  }
  return result;
}

/** The selected values as one list, or undefined if there is none or nothing in it has a value */
function collected(
  values: ArrayLike<unknown>,
  hasList: () => boolean,
): ArrayLike<unknown> | undefined {
  if (values.length === 0) {
    return hasList() ? [] : undefined;
  }
  // These have no gaps
  if (ArrayBuffer.isView(values) || pointSelection(values)) {
    return values;
  }
  const present = Array.from(values).filter((each) => each != undefined);
  return present.length > 0 ? present : undefined;
}

function compileCall(
  { name, args }: Extract<MessagePathExpression, { kind: "call" }>,
  topicName: string,
): Evaluate {
  const compiledArgs = args.map((arg) => compileNode(arg, topicName));
  const areEach = args.map(isSelection);
  const [first] = args;
  if (name === "array") {
    const value = compiledArgs[0];
    if (first == undefined || value == undefined || args.length > 1) {
      return () => undefined;
    }
    const hasList = compileHasList(first, topicName);
    return (message, resolveTopicArg, receiveTime) => {
      const result = value(message, resolveTopicArg, receiveTime);
      if (!isArrayLike(result)) {
        return result == undefined ? undefined : [result];
      }
      if (areEach[0] !== true) {
        return result;
      }
      return collected(result, () => hasList?.(message, resolveTopicArg, receiveTime) !== false);
    };
  }
  const several = Object.hasOwn(SEVERAL_VALUES, name) ? SEVERAL_VALUES[name] : undefined;
  const call = (values: readonly unknown[]) =>
    values.some((each) => each == undefined)
      ? undefined
      : several
        ? several(values)
        : applyFunction({ name }, values[0], values.slice(1));
  return (message, resolveTopicArg, receiveTime) => {
    const values = compiledArgs.map((arg) => arg(message, resolveTopicArg, receiveTime));
    const lists = values.filter((value, i) => areEach[i] === true && isArrayLike(value));
    if (lists.length === 0) {
      return call(values);
    }
    const [{ length }] = lists as [ArrayLike<unknown>];
    return lists.some((list) => (list as ArrayLike<unknown>).length !== length)
      ? undefined
      : Array.from({ length }, (_, i) =>
          call(
            values.map((value, k) =>
              areEach[k] === true && isArrayLike(value) ? value[i] : value,
            ),
          ),
        );
  };
}

/** Whether the list is there that the first slice of a path like `/a.b[:]{x>1}` selects from */
function compileHasList(node: MessagePathExpression, topicName: string): Evaluate | undefined {
  let path = node;
  while (path.kind === "modified") {
    path = path.expression;
  }
  if (path.kind !== "path" || !path.messagePath.some(isRange)) {
    return undefined;
  }
  const index = path.messagePath.findIndex(isRange);
  const list = compileNode({ ...path, messagePath: path.messagePath.slice(0, index) }, topicName);
  return (...args) => isArrayLike(list(...args));
}

/**
 * `value` after `steps`. With `isEach` it has the values that a slice selects: a call takes each of
 * them, while a modifier like `.@max` takes the whole.
 */
function afterSteps(
  value: unknown,
  steps: readonly MessagePathPart[],
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  isEach: boolean,
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
): unknown {
  let current = value;
  let isSelected = isEach;
  let unfiltered: unknown; // before the filters that follow each other, as in `walk`
  for (const step of steps) {
    unfiltered = step.type === "filter" ? (unfiltered ?? current) : undefined;
    // eslint-disable-next-line @digitalis/strict-equality
    const isNullText = current === null && step.type === "modifier" && step.name === "string";
    if (current == undefined && !isNullText) {
      return undefined;
    }
    if (isSelected && !isArrayLike(current)) {
      isSelected = false;
    }
    const next = (each: unknown, out?: unknown[]) =>
      walk(each, [step], 0, resolveTopicArg, receiveTime, out, "keep");
    if (isRange(step)) {
      const out: unknown[] = [];
      for (const each of isSelected ? Array.from(current as ArrayLike<unknown>) : [current]) {
        next(each, out);
      }
      current = out;
      isSelected = true;
    } else if (isSelected && !(step.type === "modifier" && step.isCall !== true)) {
      const values = Array.from(current as ArrayLike<unknown>);
      const list = isArrayLike(unfiltered) ? unfiltered : values;
      const [bound] = withListValues([step], 0, list);
      current =
        bound?.type === "filter"
          ? values.filter((each) => filterMatches(bound, each, messageField))
          : values.map((each) => next(each));
    } else if (isSelected) {
      current = withoutGaps(current as ArrayLike<unknown>, next);
    } else {
      current = next(current);
    }
  }
  return current;
}

/**
 * What `fn` gives for the values that are there. If it gives one for each of them, like `.@abs`, the
 * gaps stay, so the values still line up with those of another operand.
 */
function withoutGaps(
  values: ArrayLike<unknown>,
  fn: (present: ArrayLike<unknown>) => unknown,
): unknown {
  // Typed arrays have no gaps
  const present = ArrayBuffer.isView(values)
    ? values
    : Array.from(values).filter((each) => each != undefined);
  const result = fn(present);
  if (
    present.length === values.length ||
    !isArrayLike(result) ||
    result.length !== present.length
  ) {
    return result;
  }
  let index = 0;
  return Array.from(values, (each) => (each == undefined ? undefined : result[index++]));
}

/**
 * Whether `value` matches. Pass `messageField` for one that can be a message, to compare its points.
 */
export function filterMatches(
  filter: MessagePathFilter,
  value: unknown,
  getField?: GetField,
): boolean {
  const { expression } = filter;
  return expression
    ? isTest(expression) && conditionTruth(expression, value) === true
    : comparisonsTruth(filter, value, getField) === true;
}

/** Whether an expression is true for `value`, like `comparisonsTruth` */
export function conditionTruth(node: MessagePathExpression, value: unknown): boolean | undefined {
  if (node.kind === "modified" && node.modifiers.length === 0) {
    return conditionTruth(node.expression, value);
  }
  if (node.kind === "unary" && node.op === "not") {
    const operand = conditionTruth(node.operand, value);
    return operand == undefined ? undefined : !operand;
  }
  if (node.kind !== "binary" || !isCondition(node)) {
    const result = evaluateExpression(node, "", value);
    return result == undefined ? undefined : Boolean(result);
  }
  const { op, left, right } = node;
  if (op === "and" || op === "or") {
    return combineTruths(op, [conditionTruth(left, value), conditionTruth(right, value)]);
  }
  const isNull = (each: MessagePathExpression) =>
    // eslint-disable-next-line @digitalis/strict-equality
    each.kind === "literal" && each.value === null;
  const [a, b] = [left, right].map((each) =>
    isCondition(each) ? conditionTruth(each, value) : evaluateExpression(each, "", value),
  );
  if (isNull(left) || isNull(right)) {
    return nullTruth(op, isNull(left) ? b : a);
  }
  return a == undefined || b == undefined ? undefined : compareValues(op, a, b);
}

const listFilters = new WeakMap<MessagePathFilter, boolean>();

/** Whether `filter` has a function like `score.max()`, which can be that of the whole list */
function usesList(filter: MessagePathFilter): boolean {
  let result = listFilters.get(filter);
  if (result == undefined) {
    const steps = filter.expression
      ? expressionParts(filter.expression)
      : filterComparisons(filter).flatMap(({ modifiers = [] }) => modifiers);
    result = steps.some(isArrayReducer);
    listFilters.set(filter, result);
  }
  return result;
}

/**
 * `parts` with the numbers of the whole `list` in the filters from `index` on: `score.max()` in
 * `objects[:]{score==score.max()}` is the largest score, unless each object has a list of scores.
 */
export function withListValues(
  parts: readonly MessagePathPart[],
  index: number,
  list: ArrayLike<unknown>,
): readonly MessagePathPart[] {
  let result: MessagePathPart[] | undefined;
  for (let i = index; ; i++) {
    const part = parts[i];
    if (part?.type !== "filter") {
      return result ?? parts;
    }
    if (usesList(part)) {
      result ??= [...parts];
      const expression = filterToExpression(part);
      const test = mapExpression(expression, (node) => ofList(node, list));
      // A number alone is no test, so `score.max()` becomes `not not 3`
      const not = (operand: MessagePathExpression): MessagePathExpression => ({
        kind: "unary",
        op: "not",
        operand,
      });
      result[i] = filterOfExpression(
        isTest(test) || !isTest(expression) ? test : not(not(test)),
        part,
      );
    }
  }
}

/** The number that `node` gives for the whole list, or `node` if it has no function of a list */
function ofList(node: MessagePathExpression, list: ArrayLike<unknown>): MessagePathExpression {
  const steps =
    node.kind === "path" ? node.messagePath : node.kind === "modified" ? node.modifiers : [];
  const index = steps.findIndex(isArrayReducer);
  if (index < 0 || expressionPaths(node).next().done === true) {
    return node;
  }
  const before = steps.slice(0, index);
  const inner: MessagePathExpression =
    node.kind === "path"
      ? { ...node, messagePath: before }
      : withSteps((node as Extract<typeof node, { kind: "modified" }>).expression, before);
  const values = Array.from(list, (each) => evaluateExpression(inner, "", each)).filter(
    (each) => each != undefined,
  );
  if (
    values.length === 0 ||
    !values.every((each) => typeof each === "number" || typeof each === "bigint")
  ) {
    return node;
  }
  const value = applyModifier(values, steps[index] as MessagePathModifier) as number | undefined;
  return withSteps({ kind: "literal", value }, steps.slice(index + 1));
}

const compiled = new WeakMap<MessagePathExpression, Evaluate>();

/**
 * Evaluate an expression of a path on `topicName` for one of its messages. Returns a number, bigint,
 * string or boolean, an array of them (element-wise over slices or array fields), or undefined when
 * there is no value. Compiled once per expression object; global variables must be filled in.
 */
export function evaluateExpression(
  expression: MessagePathExpression,
  topicName: string,
  message: unknown,
  resolveTopicArg?: ResolveTopicArg,
  receiveTime?: ReceiveTime,
): unknown {
  let evaluate = compiled.get(expression);
  if (!evaluate) {
    evaluate = compileNode(expression, topicName);
    compiled.set(expression, evaluate);
  }
  return evaluate(message, resolveTopicArg, receiveTime);
}

/** The values `path` selects in a message on its topic; global variables must be filled in. */
export function messagePathValues(
  path: Pick<MessagePath, "topicName" | "messagePath" | "frameTargets">,
  message: unknown,
  resolveTopicArg?: ResolveTopicArg,
  receiveTime?: ReceiveTime,
): unknown[] {
  enterMessage(path, message);
  const values: unknown[] = [];
  const calculated = withListFunctions(path);
  if (calculated.messagePath[0]?.type === "expression") {
    forEachExpressionValue(calculated, message, resolveTopicArg, receiveTime, (value) => {
      values.push(value);
    });
  } else {
    walk(message, path.messagePath, 0, resolveTopicArg, receiveTime, values, "drop");
  }
  return values;
}

const calculatedPaths = new WeakMap<readonly MessagePathPart[], readonly MessagePathPart[]>();

/** `path` as one expression if it has a function that may take all values of a slice, else itself */
export function withListFunctions<T extends Pick<MessagePath, "topicName" | "messagePath">>(
  path: T,
): T {
  const { topicName, messagePath } = path;
  let result = calculatedPaths.get(messagePath);
  if (!result) {
    const [first, ...steps] = messagePath;
    const isExpression = first?.type === "expression";
    const isList = isExpression
      ? isSelection(first.expression) && steps.some(mayTakeAll)
      : listFunctionIndex(messagePath) >= 0;
    const expression: MessagePathExpression = isExpression
      ? withSteps(first.expression, steps)
      : { kind: "path", topicName, topicNameRepr: "", messagePath };
    result = isList ? [{ type: "expression", expression, repr: "" }] : messagePath;
    calculatedPaths.set(messagePath, result);
  }
  return result === messagePath ? path : { ...path, messagePath: result };
}

/**
 * Call `fn` with each value of a path that starts with an expression, after the modifiers that
 * follow it: once per element of an array result (`/t.x[:] * 2`, with its index), like a slice.
 * Values that come out undefined are skipped.
 */
export function forEachExpressionValue(
  path: Pick<MessagePath, "topicName" | "messagePath">,
  message: unknown,
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
  fn: (value: unknown, index: number | undefined) => void,
): void {
  const parts = withListFunctions(path).messagePath;
  const first = parts[0];
  if (first?.type !== "expression") {
    return;
  }
  // `.@max` applies to the whole result, so `(/a.v[:] * 2).@max` reduces the array
  const { expression } = first;
  const steps = parts.slice(1);
  const isEach = isSelection(expression);
  const result = afterSteps(
    evaluateExpression(expression, path.topicName, message, resolveTopicArg, receiveTime),
    steps,
    isEach,
    resolveTopicArg,
    receiveTime,
  );
  const isOneValue = givesOneValue(withSteps(expression, steps));
  if (!isArrayLike(result) || isOneValue) {
    if (result != undefined) {
      fn(result, undefined);
    }
    return;
  }
  for (let i = 0; i < result.length; i++) {
    if (result[i] != undefined) {
      fn(result[i], i);
    }
  }
}
