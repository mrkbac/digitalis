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

import * as _ from "lodash-es";

import { pushAll } from "@digitalis/den/collection";
import {
  expressionNodes,
  expressionPaths,
  expressionPathStructure,
  IN_FRAME,
  expressionResultStructure,
  FLOAT64_STRUCTURE,
  POINTS,
  filterComparisons,
  isArrayReducer,
  isBareField,
  isListFunction,
  isNumericStructure,
  isRange,
  isReducingStep,
  isTest,
  resultOfList,
  mapExpression,
  ofAllPoints,
  isTopicArg,
  modifierDocs,
  modifierResultStructure,
  modifierSuggestions,
  MessagePath,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathProblem,
  pathRange,
  quoteFieldNameIfNeeded,
  MessagePathPart,
  PrimitiveType,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { isTypicalFilterName } from "@digitalis/suite-base/components/MessagePathSyntax/isTypicalFilterName";
import {
  MessagePathsForStructure,
  MessagePathsForStructureArgs,
  StructureTraversalResult,
} from "@digitalis/suite-base/components/MessagePathSyntax/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { assertNever } from "@digitalis/suite-base/util/assertNever";
import { closestName } from "@digitalis/suite-base/util/closestName";
import { COMPRESSED_POINT_CLOUD_SCHEMAS } from "@digitalis/suite-base/util/draco";
import naturalSort from "@digitalis/suite-base/util/naturalSort";

import { partProblemText } from "./partProblemText";

const STRUCTURE_ITEM_INTEGER_TYPES = [
  "int8",
  "uint8",
  "int16",
  "uint16",
  "int32",
  "uint32",
  "int64",
  "uint64",
];

function isPrimitiveType(type: string): type is PrimitiveType {
  // casting _as_ PrimitiveType here to have typescript error if add a case to the union
  switch (type as PrimitiveType) {
    case "bool":
    case "int8":
    case "uint8":
    case "int16":
    case "uint16":
    case "int32":
    case "uint32":
    case "int64":
    case "uint64":
    case "float32":
    case "float64":
    case "string":
      return true;
  }
}

function structureItemIsIntegerPrimitive(item: MessagePathStructureItem) {
  return (
    item.structureType === "primitive" && STRUCTURE_ITEM_INTEGER_TYPES.includes(item.primitiveType)
  );
}

// Generate an easily navigable flat structure given some `datatypes`. We cache
// this loosely as `datatypes` don't change after the player has connected.
// The structure looks something like this:
//
// {
//   "/datatype/name": {
//     structureType: "message",
//     nextByName: {
//       "some-sub-field": {
//         structureType: "primitive",
//         primitiveType: "uint8",
//       }
//       "some-boolean-array-sub-field": {
//         structureType: "array",
//         next: {
//           structureType: "primitive",
//           primitiveType: "bool"
//         }
//       }
//     }
//   }
// }

/** The points of a cloud. The schema only knows that they are numbers with names. */
const POINTS_STRUCTURE: MessagePathStructureItem = {
  structureType: "array",
  datatype: "",
  next: {
    structureType: "message",
    datatype: "",
    isOpen: true,
    nextByName: { x: FLOAT64_STRUCTURE, y: FLOAT64_STRUCTURE, z: FLOAT64_STRUCTURE },
  },
};

/** Whether messages of a schema have points that paths can read, see `pointsOf` */
function hasPoints(datatype: string, fields: Record<string, MessagePathStructureItem>): boolean {
  return (
    COMPRESSED_POINT_CLOUD_SCHEMAS.has(datatype) ||
    (fields.fields?.structureType === "array" &&
      (fields.data ?? fields.compressed_data)?.structureType === "array" &&
      (fields.point_step ?? fields.point_stride) != undefined)
  );
}

/** Field `name` of a message, which may be one that only its data tells */
export function structureField(
  { nextByName, isOpen }: MessagePathStructureItemMessage,
  name: string,
): MessagePathStructureItem | undefined {
  return nextByName[name] ?? (isOpen === true && name !== "" ? FLOAT64_STRUCTURE : undefined);
}

const messagePathStructuresCache = new WeakMap<
  Immutable<RosDatatypes>,
  Record<string, MessagePathStructureItemMessage>
>();

export function messagePathStructures(
  datatypes: Immutable<RosDatatypes>,
): Record<string, MessagePathStructureItemMessage> {
  const cached = messagePathStructuresCache.get(datatypes);
  if (cached) {
    return cached;
  }

  const structureFor = _.memoize(
    (datatype: string, seenDatatypes: string[]): MessagePathStructureItemMessage => {
      const nextByName: Record<string, MessagePathStructureItem> = {};
      const rosDatatype = datatypes.get(datatype);
      if (!rosDatatype) {
        // "time" and "duration" are considered "built-in" types in ROS
        // If we can't find a datatype in our datatypes list we fall-back to our hard-coded versions
        if (datatype === "time" || datatype === "duration") {
          return {
            structureType: "message",
            nextByName: {
              sec: {
                structureType: "primitive",
                primitiveType: "uint32",
                datatype: "",
              },
              nsec: {
                structureType: "primitive",
                primitiveType: "uint32",
                datatype: "",
              },
            },
            datatype,
          };
        }

        throw new Error(`datatype not found: "${datatype}"`);
      }
      for (const msgField of rosDatatype.definitions) {
        if (msgField.isConstant === true) {
          continue;
        }

        if (seenDatatypes.includes(msgField.type)) {
          continue;
        }

        const next: MessagePathStructureItem = isPrimitiveType(msgField.type)
          ? {
              structureType: "primitive",
              primitiveType: msgField.type,
              datatype,
            }
          : structureFor(msgField.type, [...seenDatatypes, msgField.type]);

        if (msgField.isArray === true) {
          nextByName[msgField.name] = { structureType: "array", next, datatype };
        } else {
          nextByName[msgField.name] = next;
        }
      }
      if (!nextByName[POINTS] && hasPoints(datatype, nextByName)) {
        nextByName[POINTS] = POINTS_STRUCTURE;
      }
      return { structureType: "message", nextByName, datatype };
    },
  );

  const structures: Record<string, MessagePathStructureItemMessage> = {};
  for (const [datatype] of datatypes) {
    structures[datatype] = structureFor(datatype, []);
  }
  messagePathStructuresCache.set(datatypes, structures);

  return structures;
}

export function validTerminatingStructureItem(
  structureItem?: MessagePathStructureItem,
  validTypes?: readonly string[],
): boolean {
  return (
    !!structureItem &&
    (!validTypes ||
      validTypes.includes(structureItem.structureType) ||
      validTypes.includes(structureItem.datatype) ||
      (structureItem.structureType === "primitive" &&
        validTypes.includes(structureItem.primitiveType)))
  );
}

/**
 * Given a datatype, the array of datatypes, and a list of valid types, list out all valid strings
 * for a MessagePathStructure and its corresponding structure item.
 */
// Keyed on the structure object (stable per datatypes object, see messagePathStructures) so a
// changed schema with the same datatype name doesn't reuse stale paths.
const messagePathsCache = new WeakMap<
  MessagePathStructureItemMessage,
  Map<string, MessagePathsForStructure>
>();

export function messagePathsForStructure(
  structure: MessagePathStructureItemMessage,
  messagePathsStructureArgs?: MessagePathsForStructureArgs,
): MessagePathsForStructure {
  const { validTypes, noMultiSlices, messagePath = [] } = messagePathsStructureArgs ?? {};

  const filterRepr = messagePath
    .filter((part): part is MessagePathFilter => part.type === "filter")
    .map((f) => f.repr)
    .join("|");
  const cacheKey = `${JSON.stringify(validTypes) ?? ""}_${noMultiSlices ?? ""}_${filterRepr}`;
  let structureCache = messagePathsCache.get(structure);
  if (!structureCache) {
    structureCache = new Map();
    messagePathsCache.set(structure, structureCache);
  }
  const cached = structureCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let clonedMessagePath = [...messagePath];
  const messagePaths: MessagePathsForStructure = [];
  function traverse(structureItem: MessagePathStructureItem, builtString: string) {
    if (validTerminatingStructureItem(structureItem, validTypes)) {
      messagePaths.push({ path: builtString, terminatingStructureItem: structureItem });
    }
    if (structureItem.structureType === "message") {
      for (const [name, item] of Object.entries(structureItem.nextByName)) {
        traverse(item, `${builtString}.${quoteFieldNameIfNeeded(name)}`);
      }
    } else if (structureItem.structureType === "array") {
      if (structureItem.next.structureType === "message") {
        // When we have an array of messages, you probably want to filter on
        // some field, like `/topic.object{some_id=123}`. If we can't find a
        // typical filter name, fall back to `/topic.object[0]`.
        const typicalFilterItem = Object.entries(structureItem.next.nextByName).find(([name]) =>
          isTypicalFilterName(name),
        );
        if (typicalFilterItem) {
          const [typicalFilterName, typicalFilterValue] = typicalFilterItem;

          // Find matching filter from clonedMessagePath
          const matchingFilterPart = clonedMessagePath.find(
            (pathPart): pathPart is MessagePathFilter =>
              pathPart.type === "filter" && pathPart.path[0] === typicalFilterName,
          );

          // Format the displayed filter value
          if (matchingFilterPart) {
            // Remove the matching filter from clonedMessagePath, for future searches
            clonedMessagePath = clonedMessagePath.filter(
              (pathPart) => pathPart !== matchingFilterPart,
            );
            traverse(structureItem.next, `${builtString}[:]{${matchingFilterPart.repr}}`);
          } else if (structureItemIsIntegerPrimitive(typicalFilterValue)) {
            traverse(structureItem.next, `${builtString}[:]{${typicalFilterName}==0}`);
          } else if (
            typicalFilterValue.structureType === "primitive" &&
            typicalFilterValue.primitiveType === "string"
          ) {
            traverse(structureItem.next, `${builtString}[:]{${typicalFilterName}==""}`);
          } else {
            traverse(structureItem.next, `${builtString}[0]`);
          }
        } else if (structureItem.next.isOpen != undefined && noMultiSlices !== true) {
          // One point of a cloud says little
          traverse(structureItem.next, `${builtString}[:]`);
        } else {
          traverse(structureItem.next, `${builtString}[0]`);
        }
      } else if (noMultiSlices !== true) {
        // When dealing with an array of primitives, you likely just want a
        // scatter plot (if we can do multi-slices).
        traverse(structureItem.next, `${builtString}[:]`);
      } else {
        traverse(structureItem.next, `${builtString}[0]`);
      }
    }
  }

  traverse(structure, "");
  const result = messagePaths.sort(naturalSort("path"));

  structureCache.set(cacheKey, result);

  return result;
}

/** The field that `modifier` reads, as in `.@max(x, y)`, and a value of this structure lacks */
function missingField(
  { name: modifierName, args }: MessagePathModifier,
  input: MessagePathStructureItem | undefined,
): string | undefined {
  const missing = args.find((arg) => {
    if (typeof arg === "number" || "variableName" in arg || isTopicArg(arg)) {
      return false;
    }
    if ("value" in arg) {
      return false;
    }
    if ("text" in arg) {
      return modifierName !== IN_FRAME;
    }
    let item = input;
    for (const name of arg) {
      item = item?.structureType === "message" ? structureField(item, name) : undefined;
    }
    return item == undefined;
  });
  return missing != undefined && typeof missing === "object" && "text" in missing
    ? `"${missing.text}"`
    : (missing as readonly string[] | undefined)?.join(".");
}

/** Whether values of this structure are points, whose expressions can use all of them */
function isPointStructure(item: MessagePathStructureItem | undefined): boolean {
  return item?.structureType === "message" && (item.isOpen === true || item.isInFrame === true);
}

/** Whether what follows `parts` is an element of a list, whose filters can use the whole list */
const isListElement = (parts: readonly MessagePathPart[]): boolean =>
  parts.findLast((part) => part.type !== "filter")?.type === "slice";

/** What follows the field of a comparison, without functions like `.@min` of the whole list */
function checkedSteps(
  { path, modifiers = [] }: MessagePathFilter,
  item: MessagePathStructureItem | undefined,
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  isElement: boolean,
): NonNullable<MessagePathFilter["modifiers"]> {
  if (isPointStructure(item)) {
    return modifiers.filter((step, i) => path.length + i === 0 || !isArrayReducer(step));
  }
  const fields = path.map((name): MessagePathPart => ({ type: "name", name, repr: name }));
  return item && isElement ? withoutListFunctions(item, modifiers, fields) : modifiers;
}

/** `steps` after `before`, without those like `.max()` that are for the list of such numbers */
function withoutListFunctions<T extends MessagePathPart>(
  item: MessagePathStructureItem,
  steps: readonly T[],
  before: readonly MessagePathPart[] = [],
): T[] {
  const index = steps.findIndex(isArrayReducer);
  const field = [...before, ...steps.slice(0, index)];
  return index >= 0 && !field.some(isRange) && isNumericStructure(structureAt(item, field))
    ? steps.filter((step) => !isArrayReducer(step))
    : [...steps];
}

const structureAt = (item: MessagePathStructureItem, parts: readonly MessagePathPart[]) => {
  const { valid, structureItem } = traverseStructure(item, parts);
  return valid ? structureItem : undefined;
};

/** `(a - b).max()` in the filter of a list as `a - b`, if that is a number for each element */
function ofOneElement(
  node: MessagePathExpression,
  item: MessagePathStructureItem,
): MessagePathExpression {
  if (node.kind === "path") {
    return { ...node, messagePath: withoutListFunctions(item, node.messagePath) };
  }
  const isOfNumbers =
    node.kind === "modified" &&
    node.modifiers.some(isArrayReducer) &&
    ![...expressionNodes(node.expression)].some(
      (each) =>
        each.kind === "array" ||
        (each.kind === "call" && each.name === "array") ||
        (each.kind === "path" &&
          (each.messagePath.some(isRange) ||
            !isNumericStructure(structureAt(item, each.messagePath)))),
    );
  return isOfNumbers
    ? { ...node, modifiers: node.modifiers.filter((step) => !isArrayReducer(step)) }
    : node;
}

const NO_STREAM = { streamModifiers: false };

/** Why the expression of a filter does not fit what it filters, like `{x - 1<nope}` */
function filterExpressionProblem(
  written: MessagePathExpression,
  item: MessagePathStructureItem,
  frameSource: MessagePathStructureItem | undefined,
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  isElement: boolean,
): MessagePathProblem | undefined {
  const isPoint = isPointStructure(item);
  const expression = isPoint
    ? mapExpression(written, ofAllPoints)
    : isElement
      ? mapExpression(written, (node) => ofOneElement(node, item))
      : written;
  const arrays = new Set<MessagePathExpression>();
  for (const path of expressionPaths(expression)) {
    const { topicName, topicNameRepr, messagePath } = path;
    if (topicName !== "") {
      const loc = pathRange(path);
      const message = isPoint
        ? `${topicNameRepr}: only the points of this cloud can be read here, like x or points[:].x.@min`
        : `${topicNameRepr}: a filter can only read the fields of what it filters`;
      return { message, loc };
    }
    const [first, slice] = messagePath;
    const isList = isPoint && first?.type === "name" && first.name === POINTS;
    const parts = isList && slice?.type === "slice" ? messagePath.slice(2) : messagePath;
    const traversal = traverseWithFrame(item, parts, frameSource);
    const { valid, msgPathPart, structureItem } = traversal;
    const last = messagePath.at(-1);
    if (!valid || structureItem == undefined) {
      const isMissing = (part: MessagePathPart, i: number) =>
        part.type === "name" &&
        part.name !== "" &&
        traverseWithFrame(item, parts.slice(0, i + 1), frameSource).structureItem == undefined;
      const missing = parts.findIndex(isMissing);
      const names = parts.slice(0, missing + 1).flatMap((p) => (p.type === "name" ? p.repr : []));
      const misfit = msgPathPart ?? last;
      const message =
        missing >= 0
          ? `No such field: ${names.join(".")}`
          : misfit && misfit.type !== "expression"
            ? partProblemText(misfit)
            : "Pick a field";
      return {
        message,
        ...traversalProblem({ messagePath: parts }, traversal, item, NO_STREAM, frameSource),
      };
    }
    const element = structureItem.structureType === "array" ? structureItem.next : structureItem;
    const loc = first?.loc && last?.loc && { start: first.loc.start, end: last.loc.end };
    if (element.structureType !== "primitive") {
      return { message: "Pick a field that is a number, text or boolean", loc };
    }
    if (isPoint) {
      // Each field stands for the numbers of all points, one of which is compared at a time
      if (parts === messagePath || !slice || isRange(slice)) {
        arrays.add(path);
      }
      const isPart =
        parts !== messagePath &&
        slice?.type === "slice" &&
        isRange(slice) &&
        (slice.start !== 0 || slice.end !== Infinity || parts[0]?.type === "filter");
      if (isPart && !isReducedPart(expression, path)) {
        const message = "Put a function around some of the points, like mean(array(points[0:9].x))";
        return { message, loc };
      }
    } else if (structureItem.structureType === "array" || givesSeveral(item, messagePath)) {
      arrays.add(path);
    }
  }
  const result = expressionPathStructure(
    { messagePath: [{ type: "expression", expression, repr: "" }] },
    (operand) => arrays.has(operand),
  );
  return "problem" in result ? result.problem : undefined;
}

/** Whether a function right around `path` makes one number of it: `(points[0:9].x).@mean` */
function isReducedPart(expression: MessagePathExpression, path: MessagePathExpression): boolean {
  // `mean(array(points[0:9].x))` is a function of one value, as in `array(points[0:9].x).mean()`
  const unwrapped = mapExpression(expression, (node) =>
    node.kind === "call" && node.name === "array" && node.args.length === 1 ? node.args[0]! : node,
  );
  return [...expressionNodes(unwrapped)].some((node) => {
    let inner = node;
    let isReduced = false;
    while (inner.kind === "modified") {
      isReduced ||= inner.modifiers.some(isReducingStep);
      inner = inner.expression;
    }
    return isReduced && inner === path;
  });
}

/** Whether messages of this structure tell the frame of their positions */
export function hasFrame(item: MessagePathStructureItem | undefined): boolean {
  if (item?.structureType !== "message") {
    return false;
  }
  const { header, frame_id } = item.nextByName;
  return (
    isPointStructure(item) ||
    frame_id != undefined ||
    (header?.structureType === "message" && header.nextByName.frame_id != undefined)
  );
}

// Traverse down the structure given a `messagePath`. Return if the path
// is valid, given the structure, `validTypes`, and `noMultiSlices`.
//
// We return the `msgPathPart` that was invalid to determine what sort
// of autocomplete we should show.
//
// We use memoizeWeak because it works with multiple arguments (lodash's memoize
// does not) and does not hold onto objects as strongly (it uses WeakMap).
export const traverseStructure = (
  initialStructureItem: MessagePathStructureItem | undefined,
  messagePath: readonly MessagePathPart[],
): StructureTraversalResult =>
  traverseWithFrame(initialStructureItem, messagePath, initialStructureItem);

/** `initialFrameSource`: the message that tells the frame of the values, undefined after an `.@in` */
function traverseWithFrame(
  initialStructureItem: MessagePathStructureItem | undefined,
  messagePath: readonly MessagePathPart[],
  initialFrameSource: MessagePathStructureItem | undefined,
): StructureTraversalResult {
  let structureItem = initialStructureItem;
  let frameSource = initialFrameSource;
  if (!structureItem) {
    return { valid: false, msgPathPart: undefined, structureItem: undefined };
  }
  for (const [index, msgPathPart] of messagePath.entries()) {
    if (!structureItem) {
      return { valid: false, msgPathPart, structureItem };
    }
    if (msgPathPart.type === "name") {
      if (structureItem.structureType !== "message") {
        return { valid: false, msgPathPart, structureItem };
      }
      const next: MessagePathStructureItem | undefined = structureField(
        structureItem,
        msgPathPart.name,
      );
      structureItem = next;
    } else if (msgPathPart.type === "slice") {
      if (structureItem.structureType !== "array") {
        return { valid: false, msgPathPart, structureItem };
      }
      structureItem = structureItem.next;
    } else if (msgPathPart.type === "filter") {
      if (msgPathPart.expression) {
        if (
          !isTest(msgPathPart.expression) ||
          filterExpressionProblem(
            msgPathPart.expression,
            structureItem,
            frameSource,
            isListElement(messagePath.slice(0, index)),
          ) != undefined
        ) {
          return { valid: false, msgPathPart, structureItem };
        }
        continue;
      }
      // A filter without a field compares the value itself, e.g. `.@norm{<=30}`. `null` is a value.
      if (
        msgPathPart.logic == undefined &&
        msgPathPart.path.length === 0 &&
        !msgPathPart.modifiers &&
        // eslint-disable-next-line @digitalis/strict-equality
        msgPathPart.value !== undefined
      ) {
        if (structureItem.structureType !== "primitive") {
          return { valid: false, msgPathPart, structureItem };
        }
        continue;
      }
      for (const comparison of filterComparisons(msgPathPart)) {
        const complete =
          // eslint-disable-next-line @digitalis/strict-equality
          comparison.value !== undefined || isBareField(comparison);
        if (
          // A function like `{@norm<2}` can also take an array
          (structureItem.structureType !== "message" && !comparison.modifiers) ||
          (comparison.path.length === 0 && !comparison.modifiers) ||
          !complete
        ) {
          return { valid: false, msgPathPart, structureItem };
        }
        let currentItem: MessagePathStructureItem | undefined = structureItem;
        for (const name of comparison.path) {
          if (currentItem.structureType !== "message") {
            return { valid: false, msgPathPart, structureItem };
          }
          currentItem = structureField(currentItem, name);
          if (currentItem == undefined) {
            return { valid: false, msgPathPart, structureItem };
          }
        }
        let comparisonFrame = frameSource;
        const isElement = isListElement(messagePath.slice(0, index));
        for (const modifier of checkedSteps(comparison, structureItem, isElement)) {
          if (modifier.type === "name") {
            currentItem =
              currentItem.structureType === "message"
                ? structureField(currentItem, modifier.name)
                : undefined;
            if (currentItem == undefined) {
              return { valid: false, msgPathPart, structureItem };
            }
            continue;
          }
          if (missingField(modifier, currentItem) != undefined) {
            return { valid: false, msgPathPart, structureItem };
          }
          currentItem = modifierResultStructure(modifier, currentItem);
          if (
            currentItem == undefined ||
            (modifier.name === IN_FRAME && !hasFrame(comparisonFrame))
          ) {
            return { valid: false, msgPathPart, structureItem };
          }
          if (modifier.name === IN_FRAME) {
            comparisonFrame = undefined;
          }
        }
      }
    } else if (msgPathPart.type === "modifier") {
      const next =
        modifierResultStructure(msgPathPart, structureItem) ??
        (isListFunction(msgPathPart) &&
        givesSeveral(initialStructureItem, messagePath.slice(0, index))
          ? resultOfList(msgPathPart, structureItem)
          : undefined);
      if (!next || (msgPathPart.name === IN_FRAME && !hasFrame(frameSource))) {
        return { valid: false, msgPathPart, structureItem };
      }
      if (msgPathPart.name === IN_FRAME) {
        // The value is no longer in the frame of the message
        frameSource = undefined;
      }
      structureItem = next;
      //eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    } else if (msgPathPart.type === "expression") {
      // Operands are checked against their own topics, see `checkExpressionPath`
      structureItem = expressionResultStructure(msgPathPart.expression);
    } else {
      assertNever(
        msgPathPart,
        `Invalid msgPathPart.type: ${(msgPathPart as MessagePathPart).type} `,
      );
    }
  }
  return { valid: true, msgPathPart: undefined, structureItem };
}

/**
 * Whether `parts` give several values from `item`: a slice does, unless a function like `.length()`
 * that fits none of them takes them all.
 */
export function givesSeveral(
  item: MessagePathStructureItem | undefined,
  parts: readonly MessagePathPart[],
): boolean {
  const slice = parts.findLastIndex(isRange);
  return (
    slice >= 0 &&
    !parts.some((part, i) => {
      const each =
        i > slice && isListFunction(part) ? traverseStructure(item, parts.slice(0, i)) : undefined;
      return (
        each?.structureItem != undefined &&
        modifierResultStructure(part as MessagePathModifier, each.structureItem) == undefined
      );
    })
  );
}

/** The modifier probably meant by one that is unknown for `input`, e.g. `.rond(2)`. */
export function modifierFix(
  { name, repr }: MessagePathModifier,
  input: MessagePathStructureItem | undefined,
  options: { streamModifiers: boolean },
): string | undefined {
  const names = modifierSuggestions(input, options).map((item) => item.split("(")[0]!);
  const closest = modifierDocs(name) ? undefined : closestName(name, names);
  const args = repr.slice(name.length);
  return closest != undefined ? `.${closest}${args.startsWith("(") ? args : "()"}` : undefined;
}

/**
 * Where a path does not fit its structure, and what was probably meant there: the unknown field, or
 * the part that does not fit what is before it. Has a message only if it is a special case. For a path that does fit, this is its last part.
 */
export function traversalProblem(
  { messagePath, topicLoc }: Pick<MessagePath, "messagePath" | "topicLoc">,
  { msgPathPart, structureItem }: StructureTraversalResult,
  structure: MessagePathStructureItem | undefined,
  options: { streamModifiers: boolean },
  frameSource = structure,
): Partial<MessagePathProblem> {
  const partIndex = msgPathPart ? messagePath.indexOf(msgPathPart) : messagePath.length;
  // An unknown field is only noticed at the part after it
  const index = msgPathPart && structureItem ? partIndex : partIndex - 1;
  const part = messagePath[index];
  if (part?.type === "filter" && part.expression && structureItem) {
    return (
      (isTest(part.expression)
        ? filterExpressionProblem(
            part.expression,
            structureItem,
            frameSource,
            isListElement(messagePath.slice(0, index)),
          )
        : undefined) ?? { loc: part.loc }
    );
  }
  if (part?.type === "filter" && msgPathPart === part) {
    for (const comparison of filterComparisons(part)) {
      const { path, nameLoc } = comparison;
      const isElement = isListElement(messagePath.slice(0, index));
      const modifiers = checkedSteps(comparison, structureItem, isElement);
      let start = nameLoc;
      const fields = path.map((name): MessagePathPart => {
        const loc = { start, end: start + name.length };
        start = loc.end + 1;
        return { type: "name", name, repr: name, loc };
      });
      pushAll(fields, modifiers);
      const result = traverseWithFrame(structureItem, fields, frameSource);
      if (!result.valid || result.structureItem == undefined) {
        return traversalProblem(
          { messagePath: fields, topicLoc },
          result,
          structureItem,
          options,
          frameSource,
        );
      }
      for (const [i, modifier] of modifiers.entries()) {
        if (modifier.type === "name") {
          continue;
        }
        const input = traverseWithFrame(
          structureItem,
          fields.slice(0, path.length + i),
          frameSource,
        );
        const missing = missingField(modifier, input.structureItem);
        if (missing != undefined) {
          return { message: `No such field: ${missing}`, loc: modifier.loc };
        }
      }
    }
  }
  const loc = part?.loc ?? topicLoc;
  const container =
    part && traverseWithFrame(structure, messagePath.slice(0, index), frameSource).structureItem;
  if (part?.type === "modifier") {
    return { loc, fix: modifierFix(part, container, options) };
  }
  if (
    part?.type === "name" &&
    part.name !== "" &&
    container != undefined &&
    (container.structureType !== "message" || !structureField(container, part.name)) &&
    modifierResultStructure({ name: part.name, args: [] }, container)
  ) {
    const call = `${part.name}()`;
    return { message: `.${part.name} is a function, written .${call}`, loc, fix: call };
  }
  if (part?.type !== "name" || container?.structureType !== "message") {
    return { loc };
  }
  const names = Object.keys(container.nextByName);
  // `/a.x-2` reads as a field `x-2`
  const [, field, number] = /^(.*\w)-(\d*)$/.exec(part.name) ?? [];
  if (
    part.loc &&
    part.repr === part.name &&
    field != undefined &&
    names.includes(field) &&
    !names.includes(part.name)
  ) {
    const start = part.loc.start + field.length;
    return {
      message: "Put spaces around operators, like /a.x - /a.y",
      loc: { start, end: part.loc.end },
      fix: ` - ${number}`,
    };
  }
  const closest = closestName(part.name, names);
  return { loc, fix: closest != undefined ? quoteFieldNameIfNeeded(closest) : undefined };
}
