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
import { useCallback, useMemo } from "react";

import { filterMap } from "@digitalis/den/collection";
import { useDeepMemo, useShallowMemo } from "@digitalis/hooks";
import {
  applyModifier,
  constantPathValues,
  createFrameTarget,
  enterMessage,
  forEachExpressionValue,
  FrameTarget,
  IN_FRAME,
  filterMatches,
  isArrayLike,
  isConstantPath,
  isFilterVariable,
  mapExpression,
  mapFilterComparisons,
  sliceIndexRange,
  quoteTopicNameIfNeeded,
  parseMessagePath,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
  MessagePath,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathModifierArg,
  MessagePathPart,
  MessagePathStep,
  MessagePathTextArg,
  MessagePathVariable,
  messageField,
  selectPoints,
  withListFunctions,
  withListValues,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import * as PanelAPI from "@digitalis/suite-base/PanelAPI";
import { frameTransformsOf } from "@digitalis/suite-base/components/FrameTransforms/store";
import type { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { usePathVariables } from "@digitalis/suite-base/hooks/usePathVariables";
import { MessageEvent, Topic } from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import {
  enumValuesByDatatypeAndField,
  extractTypeFromStudioEnumAnnotation,
} from "@digitalis/suite-base/util/enums";

import type { TopicArgIndex } from "./TopicArgIndex";
import { TypicalFilterNames } from "./isTypicalFilterName";
import { messagePathStructures, structureField } from "./messagePathsForDatatype";
import { resolveEnumNamesInPath } from "./resolveEnumNames";
import { filterLiteral, stringifyMessagePath, stringifyMessagePathPart } from "./stringifyRosPath";

type ValueInMapRecord<T> = T extends Map<unknown, infer I> ? I : never;

export type MessagePathDataItem = {
  value: unknown; // The actual value.
  path: string; // The path to get to this value. Tries to use "nice ids" like `[:]{some_id==123}` wherever possible.
  constantName?: string; // The name of the constant that the value matches up with, if any.
};

/** In place of a message for a path that reads no topic, like `2 * 4` */
export const NO_MESSAGE: MessageEvent = {
  topic: "",
  schemaName: "",
  receiveTime: { sec: 0, nsec: 0 },
  message: undefined,
  sizeInBytes: 0,
};

// Given a set of message paths, this returns a function that you can call to resolve a single path
// and message to an array of `MessagePathDataItem` objects. The array+objects will be the same by
// reference, as long as topics/datatypes/global variables haven't changed in the meantime. Other
// topics' fields used as modifier arguments come from `topicArgs`.
export function useCachedGetMessagePathDataItems(
  paths: readonly string[],
): (
  path: string,
  message: MessageEvent,
  topicArgs?: TopicArgIndex,
) => MessagePathDataItem[] | undefined {
  const { topics: providerTopics, datatypes } = PanelAPI.useDataSourceInfo();
  const memoizedPaths = useShallowMemo(paths);
  const globalVariables = usePathVariables(memoizedPaths);

  const parsedPaths = useMemo(() => {
    return filterMap(memoizedPaths, (path) => {
      const rosPath = parseMessagePath(path);
      return rosPath ? ([path, rosPath] satisfies [string, MessagePath]) : undefined;
    });
  }, [memoizedPaths]);

  // We first fill in global variables in the paths, so we can later see which paths have really
  // changed when the global variables have changed.
  const unmemoizedFilledInPaths = useMemo(() => {
    const filledInPaths: Record<string, MessagePath> = {};
    for (const [path, parsedPath] of parsedPaths) {
      filledInPaths[path] = fillInGlobalVariablesInPath(parsedPath, globalVariables);
    }
    return filledInPaths;
  }, [globalVariables, parsedPaths]);
  const memoizedFilledInPaths = useDeepMemo(unmemoizedFilledInPaths);

  const topicsByName = useMemo(() => _.keyBy(providerTopics, ({ name }) => name), [providerTopics]);

  // Filter down topics and datatypes to only the ones we need to process the requested paths, so
  // our result can be dependent on the relevant topics only. Without this, adding topics/datatypes
  // dynamically would result in panels clearing out when their message reducers change as a result
  // of the change in topics/datatypes identity from the player.
  const unmemoizedRelevantTopics = useMemo(() => {
    const seenNames = new Set<string>();
    const result: Topic[] = [];
    for (const [, parsedPath] of parsedPaths) {
      if (seenNames.has(parsedPath.topicName)) {
        continue;
      }
      seenNames.add(parsedPath.topicName);
      const topic = topicsByName[parsedPath.topicName];
      if (topic) {
        result.push(topic);
      }
    }
    return result;
  }, [topicsByName, parsedPaths]);
  const relevantTopics = useDeepMemo(unmemoizedRelevantTopics);

  const unmemoizedRelevantDatatypes = useMemo(() => {
    const relevantDatatypes = new Map<string, Immutable<ValueInMapRecord<RosDatatypes>>>();
    function addRelevantDatatype(datatypeName: string, seen: string[]) {
      if (seen.includes(datatypeName)) {
        return;
      }

      const type = datatypes.get(datatypeName);
      if (type) {
        relevantDatatypes.set(datatypeName, type);
        for (const field of type.definitions) {
          if (
            field.isComplex === true ||
            extractTypeFromStudioEnumAnnotation(field.name) != undefined
          ) {
            addRelevantDatatype(field.type, [...seen, datatypeName]);
          }
        }
      }
    }
    for (const { schemaName } of relevantTopics.values()) {
      if (schemaName != undefined) {
        addRelevantDatatype(schemaName, []);
      }
    }
    return relevantDatatypes;
  }, [datatypes, relevantTopics]);
  const relevantDatatypes = useDeepMemo(unmemoizedRelevantDatatypes);

  const structures = useMemo(() => messagePathStructures(relevantDatatypes), [relevantDatatypes]);

  const enumValues = useMemo(
    () => enumValuesByDatatypeAndField(relevantDatatypes),
    [relevantDatatypes],
  );

  const resolvedPaths = useMemo(
    () =>
      _.mapValues(memoizedFilledInPaths, (path) =>
        resolveEnumNamesInPath(
          path,
          structures,
          enumValues,
          topicsByName[path.topicName]?.schemaName,
        ),
      ),
    [memoizedFilledInPaths, structures, enumValues, topicsByName],
  );

  return useCallback(
    (
      path: string,
      message: MessageEvent,
      topicArgs?: TopicArgIndex,
    ): MessagePathDataItem[] | undefined => {
      if (!memoizedPaths.includes(path)) {
        throw new Error(`path (${path}) was not in the list of cached paths`);
      }
      const filledInPath = resolvedPaths[path];
      if (!filledInPath) {
        return;
      }
      const messagePathDataItems = getMessagePathDataItems(
        message,
        filledInPath,
        topicsByName,
        structures,
        enumValues,
        topicArgs,
      );
      return messagePathDataItems;
    },
    [memoizedPaths, resolvedPaths, topicsByName, structures, enumValues],
  );
}

/** Functions that look for a value of any type. Others take numbers, also those written as text. */
const TYPED_ARGS: ReadonlySet<string> = new Set(["contains", "starts_with", "ends_with"]);

const typedArg = (value: unknown): MessagePathModifierArg =>
  typeof value === "number" ? value : typeof value === "string" ? { text: value } : { value };

/** The value of a variable, which can be a list */
function variableNode(value: unknown): MessagePathExpression {
  if (Array.isArray(value)) {
    return { kind: "array", items: value.map(variableNode) };
  }
  return {
    kind: "literal",
    value:
      typeof value === "number" || typeof value === "string" || typeof value === "boolean"
        ? value
        : undefined,
  };
}

/** What replaces the variables in the parts of a path */
function fillInFunctions(globalVariables: GlobalVariables) {
  const transforms = frameTransformsOf(globalVariables);
  // One for each frame, so a transform is looked up once for a message
  const targets = new Map<string, FrameTarget>();
  const fillInFrame = (frame: string): MessagePathTextArg => {
    if (!transforms) {
      return { text: frame };
    }
    const target = targets.get(frame) ?? createFrameTarget(frame, transforms);
    targets.set(frame, target);
    return { text: frame, target };
  };
  const scalarOf = (name: string): number | string | boolean | undefined => {
    const value = globalVariables[name];
    return typeof value === "object" ? undefined : value;
  };
  // An unset or non-numeric variable is `unset`
  const boundOf = (bound: number | MessagePathVariable, unset: number): number => {
    const value = typeof bound === "object" ? Number(globalVariables[bound.variableName]) : bound;
    return isNaN(value) ? unset : value;
  };
  const fillInArg = (name: string, arg: MessagePathModifierArg): MessagePathModifierArg => {
    // The one function that takes a text
    const isFrame = name === IN_FRAME;
    if (isFrame && typeof arg === "object" && "text" in arg) {
      return fillInFrame(arg.text);
    }
    if (typeof arg !== "object" || !("variableName" in arg)) {
      return arg;
    }
    if (isFrame) {
      return fillInFrame(String(scalarOf(arg.variableName) ?? ""));
    }
    return TYPED_ARGS.has(name) ? typedArg(globalVariables[arg.variableName]) : boundOf(arg, NaN);
  };
  const fillInModifier = (modifier: MessagePathModifier): MessagePathModifier => ({
    ...modifier,
    args: modifier.args.map((arg) => fillInArg(modifier.name, arg)),
  });
  const fillInFilter = (filter: MessagePathFilter): MessagePathFilter => {
    if (filter.expression) {
      return { ...filter, expression: mapExpression(filter.expression, fillInNode) };
    }
    return mapFilterComparisons(filter, (comparison) => ({
      ...comparison,
      ...(isFilterVariable(comparison.value) && {
        value: scalarOf(comparison.value.variableName),
      }),
      ...(comparison.modifiers && {
        modifiers: comparison.modifiers.map((step) =>
          step.type === "modifier" ? fillInModifier(step) : step,
        ),
      }),
    }));
  };
  const fillInNode = (node: MessagePathExpression): MessagePathExpression => {
    switch (node.kind) {
      case "variable":
        return variableNode(globalVariables[node.variableName]);
      case "path":
        return { ...node, messagePath: node.messagePath.map(fillInPart) };
      case "modified":
        return { ...node, modifiers: node.modifiers.map(fillInPart) as MessagePathStep[] };
      case "unary":
      case "binary":
      case "call":
      case "array":
      case "literal":
        return node;
    }
  };
  const fillInPart = (part: MessagePathPart): MessagePathPart => {
    switch (part.type) {
      case "name":
        return part;
      case "slice":
        return { ...part, start: boundOf(part.start, 0), end: boundOf(part.end, Infinity) };
      case "filter":
        return fillInFilter(part);
      case "modifier":
        return fillInModifier(part);
      case "expression":
        return { ...part, expression: mapExpression(part.expression, fillInNode) };
    }
  };
  return { fillInModifier, fillInFilter, fillInNode, fillInPart, targets };
}

/** `filter` with the values of its variables, for filters outside a path */
export function fillInGlobalVariablesInFilter(
  filter: MessagePathFilter,
  globalVariables: GlobalVariables,
): MessagePathFilter {
  return fillInFunctions(globalVariables).fillInFilter(filter);
}

export function fillInGlobalVariablesInPath(
  rosPath: MessagePath,
  globalVariables: GlobalVariables,
): MessagePath {
  const { fillInModifier, fillInNode, fillInPart, targets } = fillInFunctions(globalVariables);
  const filledIn: MessagePath = {
    ...rosPath,
    messagePath: rosPath.messagePath.map(fillInPart),
    modifiersAfter: rosPath.modifiersAfter?.map(fillInModifier),
    ...(rosPath.mathAfter && { mathAfter: mapExpression(rosPath.mathAfter, fillInNode) }),
  };
  return targets.size > 0 ? { ...filledIn, frameTargets: [...targets.values()] } : filledIn;
}

/** `[:]{some_id==123}` for an array element with a field that is typically filtered on */
function typicalFilter(element: unknown): string | undefined {
  if (typeof element !== "object" || element == undefined) {
    return undefined;
  }
  const name = TypicalFilterNames.find((id) => id in element);
  const literal = name && filterLiteral((element as Record<string, unknown>)[name]);
  return literal ? `[:]{${name}==${literal}}` : undefined;
}

// Get a new item that has `queriedData` set to the values and paths as queried by `rosPath`.
// Exported for tests.
export function getMessagePathDataItems(
  message: MessageEvent,
  filledInPath: MessagePath,
  topicsByName: Record<string, Topic>,
  structures: Record<string, MessagePathStructureItemMessage>,
  enumValues: ReturnType<typeof enumValuesByDatatypeAndField>,
  topicArgs?: TopicArgIndex,
): MessagePathDataItem[] | undefined {
  if (isConstantPath(filledInPath)) {
    const path = stringifyMessagePath(filledInPath);
    return constantPathValues(filledInPath).map((value) => ({
      value,
      path,
      constantName: undefined,
    }));
  }
  const topic = topicsByName[filledInPath.topicName];

  // We don't care about messages that don't match the topic we're looking for.
  if (!topic || message.topic !== filledInPath.topicName) {
    return;
  }

  enterMessage(filledInPath, message.message);
  const resolveTopicArg = topicArgs?.resolverFor(filledInPath, message.receiveTime);
  const receiveTime = message.recordedTime ?? message.receiveTime;
  const queriedData: MessagePathDataItem[] = [];
  let parts = filledInPath.messagePath;
  // Traverse the message (via `value`) and the `messagePath` at the same time. Also keep track
  // of a `path` string that we should show in the tooltip of the point.
  function traverse(
    value: unknown,
    pathIndex: number,
    path: string,
    structureItem: MessagePathStructureItem | undefined,
  ) {
    const pathItem = parts[pathIndex];
    if (!pathItem) {
      // If we're at the end of the `messagePath`, we're done! Just store the point, even if the
      // value itself is null/undefined (e.g. a message field explicitly set to null).
      let constantName: string | undefined;
      // The field the value came from: the last name, or for an array element the one before.
      let prevPathItem = filledInPath.messagePath[pathIndex - 1];
      if (prevPathItem?.type === "slice") {
        prevPathItem = filledInPath.messagePath[pathIndex - 2];
      }
      if (prevPathItem?.type === "name") {
        const enumMap = structureItem != undefined ? enumValues[structureItem.datatype] : undefined;
        constantName = enumMap?.[prevPathItem.name]?.[String(value)];
      }
      queriedData.push({ value, path, constantName });
      return;
    }

    // `null` as text is empty
    // eslint-disable-next-line @digitalis/strict-equality
    const isNullText = value === null && pathItem.type === "modifier" && pathItem.name === "string";
    if (value == undefined && !isNullText) {
      return;
    }
    const structureType = structureItem?.structureType;
    switch (pathItem.type) {
      case "name":
        if (
          typeof value === "object" &&
          value != undefined &&
          (structureType ?? "message") === "message"
        ) {
          const next =
            structureItem?.structureType === "message"
              ? structureField(structureItem, pathItem.name)
              : undefined;
          const field = messageField(value, pathItem.name);
          traverse(field, pathIndex + 1, `${path}.${pathItem.repr}`, next);
        }
        return;
      case "slice": {
        if (!isArrayLike(value) || (structureType ?? "array") !== "array") {
          return;
        }
        const { start, end } = pathItem;
        if (typeof start === "object" || typeof end === "object") {
          throw new Error(
            "getMessagePathDataItems only works on paths where global variables have been filled in",
          );
        }
        const next = structureItem?.structureType === "array" ? structureItem.next : undefined;
        const selected = selectPoints(value, filledInPath.messagePath, pathIndex);
        if (selected) {
          const { selection, next: nextIndex } = selected;
          const filters = filledInPath.messagePath
            .slice(pathIndex + 1, nextIndex)
            .map((part) => (part.type === "filter" ? `{${part.repr}}` : ""))
            .join("");
          // A field alone is read as a column, without an object per point
          const field = filledInPath.messagePath[nextIndex];
          const column = field?.type === "name" ? selection.numbers(field.name) : undefined;
          const isColumn = field?.type === "name" && column != undefined;
          const values = column ?? selection.list();
          const after = isColumn ? `.${field.repr}` : "";
          const valueStructure =
            isColumn && next?.structureType === "message" ? structureField(next, field.name) : next;
          for (let i = 0; i < selection.length; i++) {
            const selector = filters !== "" ? `[:]${filters}` : `[${selection.indexAt(i)}]`;
            traverse(
              values[i],
              isColumn ? nextIndex + 1 : nextIndex,
              path + selector + after,
              valueStructure,
            );
          }
          return;
        }
        // A filter after this names the element by itself
        const isFiltered = filledInPath.messagePath[pathIndex + 1]?.type === "filter";
        const { first, last } = sliceIndexRange(start, end, value.length);
        const partsBefore = parts;
        parts = withListValues(parts, pathIndex + 1, value);
        for (let index = first; index <= last; index++) {
          const element = value[index];
          if (element == undefined) {
            continue;
          }
          // Show negative slices as offsets from the end, since that's how the user wrote them.
          const selector = isFiltered
            ? "[:]"
            : (typicalFilter(element) ?? `[${start < 0 ? index - value.length : index}]`);
          traverse(element, pathIndex + 1, path + selector, next);
        }
        parts = partsBefore;
        return;
      }
      case "filter":
        if (filterMatches(pathItem, value, messageField)) {
          traverse(value, pathIndex + 1, `${path}{${pathItem.repr}}`, structureItem);
        }
        return;
      case "modifier": {
        const modified = applyModifier(value, pathItem, resolveTopicArg, receiveTime);
        if (modified != undefined) {
          // The schema does not describe modifier results
          traverse(modified, pathIndex + 1, path + stringifyMessagePathPart(pathItem), undefined);
        }
        return;
      }
      case "expression":
        return;
    }
  }
  // An expression is always the first part, followed only by modifiers. Kept apart from
  // `traverse` so plain paths keep their speed.
  const calculated = withListFunctions(filledInPath);
  const [first, ...modifiers] = calculated.messagePath;
  if (first?.type === "expression") {
    const isWhole = calculated !== filledInPath;
    const text = isWhole ? stringifyMessagePath(filledInPath) : first.repr;
    const suffix = modifiers.map(stringifyMessagePathPart).join("");
    forEachExpressionValue(
      calculated,
      message.message,
      resolveTopicArg,
      receiveTime,
      (value, index) => {
        // An index after a slice would be that in each value, so `array` makes them one list. It
        // has only the values that are there.
        const element = isWhole ? `array(${text})[${queriedData.length}]` : `(${text})[${index}]`;
        const path = index == undefined ? text : element;
        queriedData.push({ value, path: path + suffix, constantName: undefined });
      },
    );
    return queriedData;
  }
  const structure: MessagePathStructureItemMessage | undefined =
    // If the topic has no schema, we can at least allow accessing the root message
    topic.schemaName == undefined
      ? { structureType: "message", datatype: "", nextByName: {} }
      : structures[topic.schemaName];
  if (structure) {
    traverse(message.message, 0, quoteTopicNameIfNeeded(filledInPath.topicName), structure);
  }
  return queriedData;
}

export type MessageAndData = {
  messageEvent: MessageEvent;
  queriedData: MessagePathDataItem[];
};
