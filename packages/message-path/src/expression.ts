// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { STAMP_FIELDS } from "./delay";
import {
  compareLoosely,
  comparisonsMatch,
  filterComparisons,
  type GetField,
} from "./filterMatches";
import { enterMessage } from "./frames";
import {
  applyModifier,
  DELAY,
  FLOAT64_STRUCTURE,
  IN_FRAME,
  isArrayReducer,
  isTopicArg,
  modifierResultStructure,
  ReceiveTime,
  ResolveTopicArg,
  MAX_AGE,
} from "./modifiers";
import { expressionParts, expressionPaths, flatParts, isCondition } from "./parseMessagePath";
import {
  messageField,
  POINT_CLOUD_FIELDS,
  pointSelection,
  POINTS,
  PointSelection,
  sliceIndexRange,
} from "./points";
import {
  MessagePath,
  MessagePathBinaryOperator,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathPart,
  MessagePathProblem,
  MessagePathStructureItem,
  MessagePathTopicArg,
  OperatorType,
} from "./types";
import { isArrayLike, toNumber } from "./values";

const BOOL_STRUCTURE: MessagePathStructureItem = {
  structureType: "primitive",
  primitiveType: "bool",
  datatype: "",
};
const STRING_STRUCTURE: MessagePathStructureItem = {
  structureType: "primitive",
  primitiveType: "string",
  datatype: "",
};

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
  return FLOAT64_STRUCTURE;
}

/**
 * Structure of each item of a path that starts with an expression, after the modifiers in and
 * after it, or why a modifier does not fit, e.g. `.@length` on a number. `isArray`: whether the
 * expression gives an array, which only the schema tells.
 */
export function expressionPathStructure(
  path: { readonly messagePath: readonly MessagePathPart[] },
  isArray: (operand: MessagePathExpression) => boolean,
): { structure: MessagePathStructureItem } | { problem: MessagePathProblem } {
  const [first, ...modifiers] = path.messagePath;
  if (first?.type !== "expression") {
    return { problem: { message: "Not an expression" } };
  }
  const isArrayResult = resultIsArray(first.expression, isArray);
  if (typeof isArrayResult !== "boolean") {
    return { problem: isArrayResult };
  }
  const result = expressionResultStructure(first.expression);
  const checked = structureAfterModifiers(modifiers, isArrayResult ? arrayOf(result) : result);
  // An array gives one item per element
  return "structure" in checked && checked.structure.structureType === "array"
    ? { structure: checked.structure.next }
    : checked;
}

/**
 * Whether `node` gives an array, or why a modifier inside it does not fit. Operators work on each
 * element; a modifier like the one in `(a - b).@max + 1` can reduce an array to one value.
 */
function resultIsArray(
  node: MessagePathExpression,
  isArray: (operand: MessagePathExpression) => boolean,
): boolean | MessagePathProblem {
  switch (node.kind) {
    case "literal":
    case "variable":
      return false;
    case "path":
      return isArray(node);
    case "unary":
      return resultIsArray(node.operand, isArray);
    case "binary": {
      const left = resultIsArray(node.left, isArray);
      const right = resultIsArray(node.right, isArray);
      return typeof left !== "boolean" ? left : typeof right !== "boolean" ? right : left || right;
    }
    case "modified": {
      const inner = resultIsArray(node.expression, isArray);
      if (typeof inner !== "boolean") {
        return inner;
      }
      const checked = structureAfterModifiers(
        node.modifiers,
        inner ? arrayOf(FLOAT64_STRUCTURE) : FLOAT64_STRUCTURE,
      );
      return "problem" in checked ? checked.problem : checked.structure.structureType === "array";
    }
  }
}

function arrayOf(next: MessagePathStructureItem): MessagePathStructureItem {
  return { structureType: "array", next, datatype: "" };
}

/** Structure after `parts` (modifiers) from `input`, or which of them does not fit */
function structureAfterModifiers(
  parts: readonly MessagePathPart[],
  input: MessagePathStructureItem,
): { structure: MessagePathStructureItem } | { problem: MessagePathProblem } {
  let item = input;
  for (const part of parts) {
    const next = part.type === "modifier" ? modifierResultStructure(part, item) : undefined;
    if (!next) {
      const message =
        part.type === "modifier"
          ? `.@${part.repr} is unknown or does not fit ${item.structureType === "array" ? "an array" : "a number"}`
          : "Only modifiers may follow an expression";
      return { problem: { message, loc: part.loc } };
    }
    item = next;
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
function isRange(part: MessagePathPart): boolean {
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
  parts: readonly MessagePathPart[],
  index: number,
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
  out: unknown[] | undefined,
  missing: "keep" | "drop",
): unknown {
  let current = value;
  for (let i = index; i < parts.length; i++) {
    if (current == undefined) {
      return undefined;
    }
    const part = parts[i]!;
    switch (part.type) {
      case "name":
        if (typeof current === "object") {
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
          return undefined;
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

/** Comparisons need two numbers, two strings or two booleans; ordering not booleans. */
export function compareValues(
  op: MessagePathBinaryOperator,
  a: unknown,
  b: unknown,
): boolean | undefined {
  const x = toNumber(a);
  const y = toNumber(b);
  let order: number;
  if (x != undefined && y != undefined) {
    if (Number.isNaN(x) || Number.isNaN(y)) {
      return op === "!=";
    }
    // Relational operators compare a bigint and a number exactly, without rounding the bigint
    const p = a as number | bigint;
    const q = b as number | bigint;
    order = p < q ? -1 : p > q ? 1 : 0;
  } else if (typeof a === "string" && typeof b === "string") {
    order = a < b ? -1 : a > b ? 1 : 0;
  } else if (typeof a === "boolean" && typeof b === "boolean") {
    if (op !== "==" && op !== "!=") {
      return undefined;
    }
    order = a === b ? 0 : 1;
  } else {
    return undefined;
  }
  switch (op) {
    case "==":
      return order === 0;
    case "!=":
      return order !== 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
  }
  return undefined;
}

/** A boolean, or a number that is true when not 0; anything else has no truth value */
function truth(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  const x = toNumber(value);
  return x == undefined ? undefined : x !== 0 && !Number.isNaN(x);
}

function binary(op: MessagePathBinaryOperator, a: unknown, b: unknown): unknown {
  if (op === "and" || op === "or") {
    const x = truth(a);
    const y = truth(b);
    return x == undefined || y == undefined ? undefined : op === "and" ? x && y : x || y;
  }
  return COMPARISONS.has(op) ? compareValues(op, a, b) : arithmetic(op, a, b);
}

/** Whether `value` is missing (`== null`) or present (`!= null`), element-wise over an array */
function nullCheck(value: unknown, op: MessagePathBinaryOperator): unknown {
  const isMissing = op === "==";
  return isArrayLike(value)
    ? Array.from(value, (x) => (x == undefined) === isMissing)
    : (value == undefined) === isMissing;
}

/** Apply `fn` to scalars, or element-wise when either side is an array (a scalar applies to each). */
function elementWise(a: unknown, b: unknown, fn: (x: unknown, y: unknown) => unknown): unknown {
  const aArray = isArrayLike(a);
  const bArray = isArrayLike(b);
  if (!aArray && !bArray) {
    return a == undefined || b == undefined ? undefined : fn(a, b);
  }
  if (aArray && bArray && a.length !== b.length) {
    return undefined;
  }
  const length = aArray ? a.length : (b as ArrayLike<unknown>).length;
  const result = new Array<unknown>(length);
  for (let i = 0; i < length; i++) {
    const x = aArray ? a[i] : a;
    const y = bArray ? b[i] : b;
    result[i] = x == undefined || y == undefined ? undefined : fn(x, y);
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
      // `x == null` is true when `x` is missing, `x != null` when it is present
      // eslint-disable-next-line @digitalis/strict-equality
      if (node.right.kind === "literal" && node.right.value === null) {
        const left = compileNode(node.left, topicName);
        return (message, resolveTopicArg, receiveTime) =>
          nullCheck(left(message, resolveTopicArg, receiveTime), op);
      }
      const left = compileNode(node.left, topicName);
      const right = compileNode(node.right, topicName);
      const fn = (x: unknown, y: unknown) => binary(op, x, y);
      return (message, resolveTopicArg, receiveTime) =>
        elementWise(
          left(message, resolveTopicArg, receiveTime),
          right(message, resolveTopicArg, receiveTime),
          fn,
        );
    }
    case "modified": {
      const inner = compileNode(node.expression, topicName);
      const { modifiers } = node;
      return (message, resolveTopicArg, receiveTime) => {
        let value = inner(message, resolveTopicArg, receiveTime);
        for (const modifier of modifiers) {
          if (value == undefined) {
            return undefined;
          }
          value = applyModifier(value, modifier, resolveTopicArg, receiveTime);
        }
        return value;
      };
    }
  }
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
    ? isCondition(expression) && conditionMatches(expression, value)
    : comparisonsMatch(filter, value, getField);
}

/**
 * Whether an expression is true for `value`, as forgiving as `comparisonsMatch`: a missing value
 * makes only its own comparison false, and `ok==1` is true for a boolean.
 */
function conditionMatches(node: MessagePathExpression, value: unknown): boolean {
  if (node.kind === "modified" && node.modifiers.length === 0) {
    return conditionMatches(node.expression, value);
  }
  if (node.kind === "unary" && node.op === "not") {
    return !conditionMatches(node.operand, value);
  }
  if (node.kind !== "binary" || !isCondition(node)) {
    return Boolean(evaluateExpression(node, "", value));
  }
  const { op, left, right } = node;
  if (op === "and" || op === "or") {
    const isLeft = conditionMatches(left, value);
    return op === "and"
      ? isLeft && conditionMatches(right, value)
      : isLeft || conditionMatches(right, value);
  }
  const isNull = (each: MessagePathExpression) =>
    // eslint-disable-next-line @digitalis/strict-equality
    each.kind === "literal" && each.value === null;
  const [a, b] = [left, right].map((each) =>
    isCondition(each) ? conditionMatches(each, value) : evaluateExpression(each, "", value),
  );
  if (isNull(left) || isNull(right)) {
    return ((isNull(left) ? b : a) == undefined) === (op === "==");
  }
  return a != undefined && b != undefined && compareLoosely(op as OperatorType, a, b);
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
  if (path.messagePath[0]?.type === "expression") {
    forEachExpressionValue(path, message, resolveTopicArg, receiveTime, (value) => {
      values.push(value);
    });
  } else {
    walk(message, path.messagePath, 0, resolveTopicArg, receiveTime, values, "drop");
  }
  return values;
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
  const parts = path.messagePath;
  const first = parts[0];
  if (first?.type !== "expression") {
    return;
  }
  // Modifiers apply to the whole result, so `(/a.v[:] * 2).@max` reduces the array
  const result = afterModifiers(
    evaluateExpression(first.expression, path.topicName, message, resolveTopicArg, receiveTime),
    parts,
    resolveTopicArg,
    receiveTime,
  );
  if (!isArrayLike(result)) {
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

/** `value` after the modifiers that follow the expression at `parts[0]` */
function afterModifiers(
  value: unknown,
  parts: readonly MessagePathPart[],
  resolveTopicArg: ResolveTopicArg | undefined,
  receiveTime: ReceiveTime | undefined,
): unknown {
  let current = value;
  for (let i = 1; i < parts.length && current != undefined; i++) {
    const part = parts[i]!;
    current =
      part.type === "modifier"
        ? applyModifier(current, part, resolveTopicArg, receiveTime)
        : undefined;
  }
  return current;
}
