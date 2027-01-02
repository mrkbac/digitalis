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
import React, { useCallback, useMemo } from "react";

import { filterMap } from "@digitalis/den/collection";
import {
  expressionPaths,
  expressionPathStructure,
  pathVariables,
  quoteTopicNameIfNeeded,
  parseMessagePath,
  FLOAT64_STRUCTURE,
  IN_FRAME,
  MessagePath,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathPart,
  MessagePathProblem,
  MessagePathStructureItem,
  modifierResultStructure,
  messagePathSyntaxError,
  modifierSuggestions,
  PrimitiveType,
  resultOfList,
  STREAM_MODIFIERS,
  withWorkingFix,
} from "@digitalis/message-path";
import * as PanelAPI from "@digitalis/suite-base/PanelAPI";
import { Autocomplete } from "@digitalis/suite-base/components/Autocomplete/Autocomplete";
import { IAutocomplete } from "@digitalis/suite-base/components/Autocomplete/types";
import { useKnownFrames } from "@digitalis/suite-base/components/FrameTransforms/store";
import classes from "@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput.module.css";
import {
  checkExpressionPath,
  firstOperandTopic,
  lastOperandStart,
  certainProblem,
  groupModifierStart,
  groupStructure,
  missingData,
  modifierArgProblem,
} from "@digitalis/suite-base/components/MessagePathSyntax/expressionInput";
import {
  MessagePathInputBaseProps,
  StructureTraversalResult,
} from "@digitalis/suite-base/components/MessagePathSyntax/types";
import { useStructuredItemsByPath } from "@digitalis/suite-base/components/MessagePathSyntax/useStructureItemsByPath";
import { MessagePathName } from "@digitalis/suite-base/components/TopicName";
import useGlobalVariables, {
  GlobalVariables,
} from "@digitalis/suite-base/hooks/useGlobalVariables";
import { closestName } from "@digitalis/suite-base/util/closestName";
import { enumValuesByDatatypeAndField } from "@digitalis/suite-base/util/enums";

import { HighlightedMessagePath } from "./HighlightedMessagePath";
import { ModifierSuggestion } from "./ModifierSuggestion";
import {
  givesSeveral,
  hasFrame,
  modifierFix,
  traversalProblem,
  traverseStructure,
  messagePathStructures,
  messagePathsForStructure,
  validTerminatingStructureItem,
} from "./messagePathsForDatatype";
import { partProblemText } from "./partProblemText";
import { enumNameProblem } from "./resolveEnumNames";
import { stringifyMessagePathPart } from "./stringifyRosPath";
import { usePointFields, withPointFields } from "./usePointFields";

export function getFirstInvalidVariableFromRosPath(
  rosPath: MessagePath,
  globalVariables: GlobalVariables,
): { variableName: string; loc: number } | undefined {
  const globalVars = Object.keys(globalVariables);
  for (const { variableName, startLoc } of pathVariables(rosPath)) {
    if (!globalVars.includes(variableName)) {
      return { variableName, loc: startLoc };
    }
  }
  return undefined;
}

/** An error makes the path invalid; a warning says why it can't be checked or shows nothing yet. */
type PathIssue =
  | { error: MessagePathProblem; warning?: undefined }
  | { warning: MessagePathProblem; error?: undefined };

type AutocompleteState = {
  autocompleteItems: string[];
  autocompleteFilterText: string;
  autocompleteRange: { start: number; end: number };
  /** The items are functions, e.g. `abs` */
  isModifierNames?: boolean;
};

// Topic and topic-plus-field completions show their topic in color
const renderMessagePathItem = (item: string, indices: ReadonlySet<number>) => (
  <MessagePathName path={item} indices={indices} />
);

// Functions show what they do, from the same definition as the guide
export const renderModifierItem = (
  item: string,
  indices: ReadonlySet<number>,
): React.JSX.Element => <ModifierSuggestion suggestion={item} indices={indices} />;

const MAX_CURSOR_WAIT_FRAMES = 30;

/**
 * Moves the cursor once the input shows `value`: React setting it moves the cursor to the end, and
 * may do so some frames after the change. Gives up if the value never arrives, e.g. because the
 * user typed on.
 */
export function setCursorOnceValueIs(
  input: HTMLInputElement,
  value: string,
  position: number,
  framesLeft = MAX_CURSOR_WAIT_FRAMES,
): void {
  // The input can be in a panel window, whose frames keep running when the main one is hidden
  (input.ownerDocument.defaultView ?? window).requestAnimationFrame(() => {
    if (input.value === value) {
      input.setSelectionRange(position, position);
    } else if (framesLeft > 0) {
      setCursorOnceValueIs(input, value, position, framesLeft - 1);
    }
  });
}

/** Typing "}" where one was inserted with its "{" moves past it instead of adding another. */
export function typeOverClosingBrace(event: React.InputEvent<HTMLInputElement>): void {
  const { value, selectionStart, selectionEnd } = event.currentTarget;
  if (
    event.data === "}" &&
    selectionStart != undefined &&
    selectionStart === selectionEnd &&
    value[selectionStart] === "}" &&
    value.split("}").length >= value.split("{").length
  ) {
    event.preventDefault();
    event.currentTarget.setSelectionRange(selectionStart + 1, selectionStart + 1);
  }
}

/** The first modifier after a time-series modifier that does not map a number to a number. */
function getInvalidModifierAfter(rosPath: MessagePath): MessagePathModifier | undefined {
  return rosPath.modifiersAfter?.find(
    (modifier) => modifierResultStructure(modifier, FLOAT64_STRUCTURE) !== FLOAT64_STRUCTURE,
  );
}

/** What was meant instead of a problem; undefined if only the spaces around it are missing. */
function meantText(path: string, { loc, fix }: MessagePathProblem): string | undefined {
  const text = fix?.trim();
  if (!loc || text == undefined) {
    return undefined;
  }
  const isSpacing = text.replaceAll(" ", "") === path.slice(loc.start, loc.end);
  return isSpacing ? undefined : `${path[loc.start - 1] === "." ? "." : ""}${text}`;
}

function problemText(path: string, problem: MessagePathProblem): string {
  const meant = meantText(path, problem);
  return meant != undefined ? `${problem.message}. Did you mean ${meant}?` : problem.message;
}

const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

function unsupportedModifierProblem(
  path: MessagePath,
  options: { supportsMathModifiers: boolean; supportsStreamModifiers: boolean },
): MessagePathProblem | undefined {
  const modifier = path.messagePath.find((part) => part.type === "modifier");
  if (!options.supportsMathModifiers && modifier) {
    return { message: "Functions like .abs() are not supported here", loc: modifier.loc };
  }
  if (path.modifier == undefined) {
    return undefined;
  }
  const loc = path.modifierLoc;
  if (!STREAM_MODIFIERS.includes(path.modifier)) {
    return { message: `Unknown time-series function .${path.modifier}()`, loc };
  }
  if (!options.supportsStreamModifiers) {
    const message = `Time-series functions like .${path.modifier}() are not supported here`;
    return { message, loc };
  }
  const invalidAfter = getInvalidModifierAfter(path);
  if (invalidAfter) {
    return {
      message: partProblemText(invalidAfter, FLOAT64_STRUCTURE),
      loc: invalidAfter.loc,
      fix: modifierFix(invalidAfter, FLOAT64_STRUCTURE, { streamModifiers: false }),
    };
  }
  const { mathAfter } = path;
  const math =
    mathAfter &&
    expressionPathStructure(
      { messagePath: [{ type: "expression", expression: mathAfter, repr: "" }] },
      () => false,
    );
  return math && "problem" in math ? math.problem : undefined;
}

/** Why the fields of a path do not fit the topic's schema or the accepted types. */
function fieldProblemText(
  { messagePath }: MessagePath,
  traversal: StructureTraversalResult,
  validTypes: readonly string[] | undefined,
): string | undefined {
  const part = traversal.msgPathPart;
  const item = traversal.structureItem;
  if (item == undefined) {
    // Traversal only notices an unknown field at the part after it
    const unknown = messagePath.at((part ? messagePath.indexOf(part) : messagePath.length) - 1);
    return unknown?.type === "name" ? partProblemText(unknown) : "No such field";
  }
  if (!traversal.valid && part && part.type !== "expression") {
    return partProblemText(part, item);
  }
  if (validTerminatingStructureItem(item, validTypes)) {
    return undefined;
  }
  const kind = item.structureType === "primitive" ? item.primitiveType : item.structureType;
  return `A value of type ${kind} can't be used here`;
}

function fieldProblem(
  path: MessagePath,
  structure: MessagePathStructureItem,
  validTypes: readonly string[] | undefined,
  options: { streamModifiers: boolean },
): MessagePathProblem | undefined {
  const traversal = traverseStructure(structure, path.messagePath);
  const message = fieldProblemText(path, traversal, validTypes);
  if (message == undefined) {
    return undefined;
  }
  const { fix, ...problem } = traversalProblem(path, traversal, structure, options);
  // Of a path that fits, only the type is wrong
  const isMisfit = !traversal.valid || traversal.structureItem == undefined;
  return { message, ...problem, fix: isMisfit ? fix : undefined };
}

/**
 * Suggest functions for an unfinished one at the end of the path, e.g. `/topic.x.ro`, or
 * `/topic.x.@ro` as they were written before. Picked ones have no `@`.
 */
export function getModifierNameAutocomplete(
  path: string,
  structure: MessagePathStructureItem | undefined,
  {
    supportsStreamModifiers,
    frames = [],
  }: {
    supportsStreamModifiers: boolean;
    /** The frames to offer for `.in` */
    frames?: readonly string[];
  },
): AutocompleteState | undefined {
  const typed = /\.@?([\w-]*)(?:\([^()]*\))?$/.exec(path);
  if (!typed) {
    return undefined;
  }
  const start = typed.index + 1;
  const autocompleteRange = { start, end: path.length };
  const autocompleteFilterText = typed[1]!;
  const before = parseMessagePath(path.slice(0, typed.index));
  if (!before || before.mathAfter) {
    return undefined;
  }
  if (before.modifier != undefined) {
    // Only functions of one number may follow a time-series function, e.g.
    // `/topic.x.derivative().ab`, except for one more after `.unwrap()`
    return {
      autocompleteItems: modifierSuggestions(FLOAT64_STRUCTURE, {
        streamModifiers:
          supportsStreamModifiers &&
          before.modifier === "unwrap" &&
          before.modifiersAfter == undefined,
      }).filter((name) => name !== "unwrap()"),
      autocompleteFilterText,
      autocompleteRange,
    };
  }
  const { valid, structureItem } = traverseStructure(structure, before.messagePath);
  // A message has fields too, which are suggested with its functions
  const isOldSpelling = typed[0].startsWith(".@");
  if (!valid || !structureItem || (!isOldSpelling && structureItem.structureType !== "primitive")) {
    return undefined;
  }
  return {
    autocompleteItems: [
      ...functionSuggestions(structureItem, { supportsStreamModifiers, frames }),
      // Those of all values of a slice, which don't fit each of them
      ...(givesSeveral(structure, before.messagePath) ? listFunctions(structureItem) : []),
    ],
    autocompleteFilterText,
    autocompleteRange,
  };
}

/** Functions like `mean()` for the list of such values, but not for one of them */
function listFunctions(item: MessagePathStructureItem): string[] {
  const list: MessagePathStructureItem = { structureType: "array", next: item, datatype: "" };
  return modifierSuggestions(list, { streamModifiers: false }).filter((suggestion) => {
    const modifier = { name: suggestion.split("(")[0]!, args: [] };
    return (
      suggestion.endsWith("()") &&
      resultOfList(modifier, item) != undefined &&
      modifierResultStructure(modifier, item) == undefined
    );
  });
}

function functionSuggestions(
  item: MessagePathStructureItem | undefined,
  {
    supportsStreamModifiers,
    frames,
  }: { supportsStreamModifiers: boolean; frames: readonly string[] },
): string[] {
  return modifierSuggestions(item, { streamModifiers: supportsStreamModifiers }).flatMap((name) =>
    name.startsWith(`${IN_FRAME}(`) ? frames.map((frame) => `${IN_FRAME}("${frame}")`) : [name],
  );
}

/** Suggest fields of a modifier result that is a message, e.g. `/topic.orientation.@rpy.yaw`. */
export function getModifierResultFieldAutocomplete(
  path: string,
  rosPath: MessagePath,
  structure: MessagePathStructureItem | undefined,
  options: { validTypes?: readonly string[]; noMultiSlices?: boolean },
): AutocompleteState | undefined {
  const parts = rosPath.messagePath;
  const modifierIndex = parts.findLastIndex((part) => part.type === "modifier");
  const modifier = parts[modifierIndex];
  if (
    rosPath.modifier != undefined ||
    modifier?.type !== "modifier" ||
    !parts.slice(modifierIndex + 1).every((part) => part.type === "name")
  ) {
    return undefined;
  }
  const result = traverseStructure(structure, parts.slice(0, modifierIndex + 1));
  const modifierText = stringifyMessagePathPart(modifier);
  const modifierStart = path.lastIndexOf(modifierText);
  if (!result.valid || result.structureItem?.structureType !== "message" || modifierStart < 0) {
    return undefined;
  }
  const start = rosPath.topicNameRepr.length;
  const prefix = path.slice(start, modifierStart + modifierText.length);
  return {
    autocompleteItems: messagePathsForStructure(result.structureItem, options).map(
      (item) => prefix + item.path,
    ),
    autocompleteFilterText: path.slice(start),
    autocompleteRange: { start, end: Infinity },
  };
}

/** Suggest the function being typed in a filter, e.g. `{x.a}`, or `{x.@a}` as it was before */
function filterFunctionAutocomplete(
  { path, modifiers, nameLoc }: MessagePathFilter,
  item: MessagePathStructureItem,
  text: string,
): AutocompleteState | undefined {
  const last = modifiers?.at(-1);
  const field = path
    .slice(0, -1)
    .map((name): MessagePathPart => ({ type: "name", name, repr: name }));
  const owner = traverseStructure(item, field).structureItem;
  if (!last && field.length > 0 && owner?.structureType === "primitive") {
    const name = path.at(-1)!;
    // The names before it can be written in backticks
    let start = nameLoc;
    for (let i = 1; i < path.length; i++) {
      start += /^\s*(?:`(?:[^`]|``)*`|[^.`]*)\s*\.\s*/.exec(text.slice(start))?.[0].length ?? 0;
    }
    return {
      autocompleteItems: modifierSuggestions(owner, { streamModifiers: false }),
      autocompleteFilterText: name,
      autocompleteRange: { start, end: start + name.length },
      isModifierNames: true,
    };
  }
  if (!last?.loc) {
    return undefined;
  }
  const before = [
    ...path.map((name): MessagePathPart => ({ type: "name", name, repr: name })),
    ...(modifiers ?? []).slice(0, -1),
  ];
  const end = last.loc.end;
  // From the `@` of `{@name}` or `{x.@name}`; `repr` can be shorter than what was typed
  const isFirst = before.length === 0;
  const start = last.loc.start + (isFirst ? 0 : 1);
  return {
    autocompleteItems: modifierSuggestions(traverseStructure(item, before).structureItem, {
      streamModifiers: false,
    }).map((name) => (isFirst ? `.${name}` : name)),
    autocompleteFilterText: last.repr,
    autocompleteRange: { start, end },
    isModifierNames: true,
  };
}

function getExamplePrimitive(primitiveType: PrimitiveType) {
  switch (primitiveType) {
    case "string":
      return '""';
    case "bool":
      return "true";
    case "float32":
    case "float64":
    case "uint8":
    case "uint16":
    case "uint32":
    case "uint64":
    case "int8":
    case "int16":
    case "int32":
    case "int64":
      return "0";
  }
}

/**
 * To show an input field with an autocomplete so the user can enter message paths, use:
 *
 *  <MessagePathInput path={this.state.path} onChange={path => this.setState({ path })} />
 *
 * To limit the autocomplete items to only certain types of values, you can use
 *
 *  <MessagePathInput types={["message", "array", "primitives"]} />
 *
 * Or use actual ROS primitive types:
 *
 *  <MessagePathInput types={["uint16", "float64"]} />
 *
 * If you are rendering many input fields, you might want to use `<MessagePathInput index={5}>`,
 * which gets passed down to `<MessagePathInput onChange>` as the second parameter, so you can
 * avoid creating anonymous functions on every render (which will prevent the component from
 * rendering unnecessarily).
 */
export default React.memo<MessagePathInputBaseProps>(function MessagePathInput(
  props: MessagePathInputBaseProps,
) {
  const { globalVariables } = useGlobalVariables();
  const { datatypes, topics } = PanelAPI.useDataSourceInfo();

  const {
    supportsMathModifiers = false,
    supportsStreamModifiers = false,
    supportsNumbers = false,
    isOtherText = false,
    keepsFocusOnSelect = false,
    path,
    prioritizedDatatype,
    validTypes,
    validTopics,
    placeholder,
    noMultiSlices,
    variant = "standard",
  } = props;
  const disableAutocomplete = isOtherText || props.disableAutocomplete === true;

  const structureItemsByPath = useStructuredItemsByPath({
    noMultiSlices,
    validTypes,
  });

  // In an expression like `/a.x - /a.`, the operand at the end completes like a path of its own
  const wholePath = useMemo(() => parseMessagePath(path), [path]);
  const isExpression = wholePath?.messagePath[0]?.type === "expression";
  // A plain path in parentheses, `(/t.x)`, is completed as a whole
  const operandStart = useMemo(
    () => (wholePath && !isExpression ? 0 : lastOperandStart(path)),
    [path, wholePath, isExpression],
  );
  const operandPath = path.slice(operandStart);

  // An expression that is still being typed may not parse as a whole
  const pointFields = usePointFields(wholePath ? path : operandPath);
  const structures = useMemo(() => {
    const ofSchemas = messagePathStructures(datatypes);
    return pointFields ? withPointFields(ofSchemas, pointFields) : ofSchemas;
  }, [datatypes, pointFields]);

  const onChangeProp = props.onChange;
  const propsIndex = props.index;

  const onChange = useCallback(
    (event: React.SyntheticEvent, rawValue: string) => {
      // When typing a "{" character, also  insert a "}", so you get an
      // autocomplete window immediately for selecting a filter name.
      let value = rawValue;
      if ((event.nativeEvent as InputEvent).data === "{") {
        const target = event.target as HTMLInputElement;
        const newCursorPosition = target.selectionEnd ?? 0;
        value = `${value.slice(0, newCursorPosition)}}${value.slice(newCursorPosition)}`;
        setCursorOnceValueIs(target, value, newCursorPosition);
      }

      onChangeProp(value, propsIndex);
    },
    [onChangeProp, propsIndex],
  );

  const onSelect = useCallback(
    (
      rawValue: string,
      autocomplete: IAutocomplete,
      autocompleteType: ("topicName" | "messagePath" | "globalVariables") | undefined,
      autocompleteRange: { start: number; end: number },
    ) => {
      const completeStart = path.slice(0, autocompleteRange.start);
      const completeEnd = path.slice(autocompleteRange.end);

      // Check if accepting this completion would result in a path to a non-complex field.
      const completedPath = (completeStart + rawValue + completeEnd).slice(operandStart);
      const completedField = structureItemsByPath.get(completedPath);
      const isSimpleField = completedField?.structureType === "primitive";

      // If we're dealing with a topic name, and we cannot validly end in a message type,
      // add a "." so the user can keep typing to autocomplete the message path.
      const messageIsValidType = validTypes == undefined || validTypes.includes("message");
      const keepGoingAfterTopicName =
        autocompleteType === "topicName" && !messageIsValidType && !isSimpleField;
      const value = keepGoingAfterTopicName ? rawValue + "." : rawValue;

      onChangeProp(completeStart + value + completeEnd);

      // We want to continue typing if we're dealing with a topic name,
      // or if we just autocompleted something with a filter (because we might want to
      // edit that filter), or if the autocomplete already has a filter (because we might
      // have just autocompleted a name inside that filter).
      // Also keep going after a modifier with arguments, so the arguments can be edited.
      if (
        keepsFocusOnSelect ||
        keepGoingAfterTopicName ||
        value.includes("{") ||
        path.includes("{") ||
        /\([^()]/.test(value)
      ) {
        const end = autocompleteRange.start + value.length;
        // The example argument of a function, like in `mul(1)`, is there to be typed over
        const argument = /^\.?\w+\((.+)\)$/.exec(value)?.[1];
        const [selectionStart, selectionEnd] =
          argument != undefined ? [end - 1 - argument.length, end - 1] : [end, end];
        // After React commits the new value, which would otherwise reset the cursor
        setTimeout(() => {
          autocomplete.setSelectionRange(selectionStart, selectionEnd);
        }, 0);
      } else {
        autocomplete.blur();
      }
    },
    [path, operandStart, structureItemsByPath, validTypes, onChangeProp, keepsFocusOnSelect],
  );

  const knownFrames = useKnownFrames();
  const rosPath = useMemo(() => parseMessagePath(operandPath), [operandPath]);

  // Fields of other topics than the first take single indexes only: `/b.values[0]`, not `[:]`
  const firstTopic = useMemo(() => firstOperandTopic(path), [path]);
  const operandNoMultiSlices =
    noMultiSlices === true ||
    (firstTopic != undefined && rosPath != undefined && rosPath.topicName !== firstTopic);

  const topicsByName = useMemo(() => {
    const map = new Map(topics.map((topic) => [topic.name, topic]));
    return map;
  }, [topics]);

  const topic = useMemo(() => {
    if (!rosPath) {
      return undefined;
    }

    const { topicName } = rosPath;
    const result = topicsByName.get(topicName);
    return result;
  }, [rosPath, topicsByName]);

  const structureTraversalResult = useMemo((): StructureTraversalResult | undefined => {
    if (!topic || !rosPath?.messagePath) {
      return undefined;
    }
    if (topic.schemaName == undefined) {
      return {
        valid: true,
        msgPathPart: undefined,
        structureItem: {
          structureType: "message",
          nextByName: {},
          datatype: "",
        },
      };
    }

    return traverseStructure(structures[topic.schemaName], rosPath.messagePath);
  }, [structures, rosPath?.messagePath, topic]);

  const invalidGlobalVariablesVariable = useMemo(() => {
    // Locations count from the start of what was parsed
    const checked = isExpression ? wholePath : rosPath;
    const offset = isExpression ? 0 : operandStart;
    if (!checked) {
      return undefined;
    }
    const invalid = getFirstInvalidVariableFromRosPath(checked, globalVariables);
    return invalid && { ...invalid, loc: invalid.loc + offset };
  }, [globalVariables, rosPath, wholePath, isExpression, operandStart]);

  const expressionIssue = useMemo((): PathIssue | undefined => {
    if (!wholePath || !isExpression) {
      return undefined;
    }
    const check = checkExpressionPath(wholePath, topicsByName, structures, {
      streamModifiers: supportsStreamModifiers,
      validTopics,
    });
    if (check == undefined) {
      return undefined;
    }
    if ("problem" in check) {
      return { error: check.problem };
    }
    if (!validTerminatingStructureItem(check.structure, validTypes)) {
      return {
        error: { message: `The expression must give ${validTypes?.join(" or ") ?? "a value"}` },
      };
    }
    return check.unchecked && { warning: check.unchecked };
  }, [
    wholePath,
    isExpression,
    topicsByName,
    structures,
    validTypes,
    validTopics,
    supportsStreamModifiers,
  ]);

  const topicNamesAutocompleteItems = useMemo(
    () =>
      topics
        .filter(({ name }) => validTopics?.includes(name) ?? true)
        .map(({ name }) => quoteTopicNameIfNeeded(name)),
    [topics, validTopics],
  );

  const topicNamesAndFieldsAutocompleteItems = useMemo(() => {
    const topicCount = topicNamesAutocompleteItems.length;
    const structureCount = structureItemsByPath.size;
    const result = new Array(topicCount + structureCount);

    for (let i = 0; i < topicCount; i++) {
      result[i] = topicNamesAutocompleteItems[i];
    }

    // Keys are a quoted topic name followed by its field path (see structureAllItemsByPath), so
    // they are matched by prefix instead of parsing each of them (often tens of thousands)
    const prefixes = validTopics?.map(quoteTopicNameIfNeeded);
    const ofValidTopic = (key: string) =>
      prefixes == undefined ||
      prefixes.some((prefix) => key.startsWith(prefix) && ".[{".includes(key[prefix.length]!));
    let index = topicCount;
    for (const key of structureItemsByPath.keys()) {
      if (ofValidTopic(key)) {
        result[index++] = key;
      }
    }
    result.length = index;
    return result;
  }, [structureItemsByPath, topicNamesAutocompleteItems, validTopics]);

  const groupModifier = useMemo(() => groupModifierStart(path), [path]);
  // `/t.x.derivative().ab` can't be read before it is complete
  const functionAfterStream = useMemo(
    () =>
      rosPath
        ? undefined
        : getModifierNameAutocomplete(operandPath, undefined, { supportsStreamModifiers }),
    [rosPath, operandPath, supportsStreamModifiers],
  );

  const autocompleteType = useMemo(() => {
    if (groupModifier && (!isExpression || expressionIssue != undefined)) {
      return "messagePath";
    }
    if (isExpression && expressionIssue == undefined) {
      return invalidGlobalVariablesVariable ? "globalVariables" : undefined;
    }
    if (!rosPath) {
      return functionAfterStream ? "messagePath" : "topicName";
    } else if (!topic) {
      return "topicName";
    } else if (
      getInvalidModifierAfter(rosPath) != undefined ||
      structureTraversalResult?.valid !== true ||
      !validTerminatingStructureItem(structureTraversalResult.structureItem, validTypes)
    ) {
      return "messagePath";
    }

    if (invalidGlobalVariablesVariable) {
      return "globalVariables";
    }

    return undefined;
  }, [
    groupModifier,
    functionAfterStream,
    isExpression,
    expressionIssue,
    invalidGlobalVariablesVariable,
    structureTraversalResult,
    validTypes,
    rosPath,
    topic,
  ]);

  const operandAutocomplete = useMemo((): AutocompleteState => {
    if (disableAutocomplete) {
      return {
        autocompleteItems: [],
        autocompleteFilterText: "",
        autocompleteRange: { start: 0, end: Infinity },
      };
    } else if (autocompleteType === "topicName") {
      // If the operand is empty, return topic names only to show the full list of topics. Otherwise,
      // use the full set of topic names and field paths to autocomplete
      return {
        autocompleteItems: operandPath
          ? topicNamesAndFieldsAutocompleteItems
          : topicNamesAutocompleteItems,
        autocompleteFilterText: operandPath,
        autocompleteRange: { start: 0, end: Infinity },
      };
    } else if (autocompleteType === "messagePath" && groupModifier) {
      // Ranges count from the operand
      const start = groupModifier.start - operandStart;
      const given = groupStructure(groupModifier.operand, topicsByName, structures);
      return {
        autocompleteItems: [
          ...(given.structureType === "message" ? Object.keys(given.nextByName) : []),
          ...modifierSuggestions(given, {
            streamModifiers: supportsStreamModifiers && groupModifier.isWhole,
          }),
        ],
        autocompleteFilterText: operandPath.slice(start).replace(/^@/, ""),
        autocompleteRange: { start, end: Infinity },
        isModifierNames: true,
      };
    } else if (autocompleteType === "messagePath" && functionAfterStream) {
      return { ...functionAfterStream, isModifierNames: true };
    } else if (autocompleteType === "messagePath" && topic && rosPath) {
      if (
        structureTraversalResult &&
        !structureTraversalResult.valid &&
        structureTraversalResult.msgPathPart?.type === "filter" &&
        structureTraversalResult.msgPathPart.logic == undefined &&
        structureTraversalResult.msgPathPart.expression == undefined &&
        structureTraversalResult.structureItem?.structureType === "message"
      ) {
        const { msgPathPart } = structureTraversalResult;
        const functionNames = filterFunctionAutocomplete(
          msgPathPart,
          structureTraversalResult.structureItem,
          operandPath,
        );
        if (functionNames) {
          return functionNames;
        }

        const items: string[] = [];

        // Provide filter suggestions for primitive values, since they're the only kinds of values
        // that can be filtered on.
        for (const name of Object.keys(structureTraversalResult.structureItem.nextByName)) {
          const item = structureTraversalResult.structureItem.nextByName[name];
          if (item?.structureType === "primitive") {
            for (const operator of ["==", "!=", ">", ">=", "<", "<="]) {
              items.push(`${name}${operator}${getExamplePrimitive(item.primitiveType)}`);
            }
          }
        }

        const filterText = msgPathPart.path.join(".");

        return {
          autocompleteItems: items,
          autocompleteFilterText: filterText,
          autocompleteRange: {
            start: msgPathPart.nameLoc,
            end: msgPathPart.nameLoc + filterText.length,
          },
        };
      }

      const structure = topic.schemaName != undefined ? structures[topic.schemaName] : undefined;
      const functionOptions = {
        supportsStreamModifiers,
        frames: !hasFrame(structure) ? [] : knownFrames.length > 0 ? knownFrames : ["map"],
      };
      const modifierNames = supportsMathModifiers
        ? getModifierNameAutocomplete(operandPath, structure, functionOptions)
        : undefined;
      if (modifierNames) {
        return { ...modifierNames, isModifierNames: true };
      }
      const modifierAutocomplete = getModifierResultFieldAutocomplete(
        operandPath,
        rosPath,
        structure,
        {
          validTypes,
          noMultiSlices: operandNoMultiSlices,
        },
      );
      if (modifierAutocomplete) {
        return modifierAutocomplete;
      } else {
        // Exclude any initial filters ("/topic{foo=='bar'}") from the range that will be replaced
        // when the user chooses a new message path.
        const initialFilterLength =
          rosPath.messagePath[0]?.type === "filter" ? rosPath.messagePath[0].repr.length + 2 : 0;

        const start = rosPath.topicNameRepr.length + initialFilterLength;
        const fields =
          structure == undefined
            ? []
            : filterMap(
                messagePathsForStructure(structure, {
                  validTypes,
                  noMultiSlices: operandNoMultiSlices,
                  messagePath: rosPath.messagePath,
                }),
                // The message itself has path "", which is not a completion
                (item) => (item.path === "" ? undefined : item.path),
              );
        // What can be done with the message or array itself
        const last = rosPath.messagePath.at(-1);
        const owner =
          supportsMathModifiers && last?.type === "name" && last.loc
            ? traverseStructure(structure, rosPath.messagePath.slice(0, -1)).structureItem
            : undefined;
        const prefix = operandPath.slice(start, last?.loc?.start).replace(/\.$/, "");
        const functions = owner
          ? functionSuggestions(owner, functionOptions).map((name) => `${prefix}.${name}`)
          : [];

        return {
          autocompleteItems: [...fields, ...functions],
          autocompleteRange: { start, end: Infinity },
          // Filter out filters (hah!) in a pretty crude way, so autocomplete still works
          // when already having specified a filter and you want to see what other object
          // names you can complete it with. Kind of an edge case, and this doesn't work
          // ideally (because it will remove your existing filter if you actually select
          // the autocomplete item), but it's easy to do for now, and nice to have.
          autocompleteFilterText: operandPath
            .substring(rosPath.topicNameRepr.length)
            .replace(/\{[^}]*\}/g, ""),
        };
      }
    } else if (invalidGlobalVariablesVariable) {
      return {
        autocompleteItems: Object.keys(globalVariables).map((key) => `$${key}`),
        // Relative to the operand like the other ranges
        autocompleteRange: {
          start: invalidGlobalVariablesVariable.loc - operandStart,
          end:
            invalidGlobalVariablesVariable.loc -
            operandStart +
            invalidGlobalVariablesVariable.variableName.length +
            1,
        },
        autocompleteFilterText: invalidGlobalVariablesVariable.variableName,
      };
    }

    return {
      autocompleteItems: [],
      autocompleteFilterText: "",
      autocompleteRange: { start: 0, end: Infinity },
    };
  }, [
    disableAutocomplete,
    autocompleteType,
    groupModifier,
    functionAfterStream,
    topic,
    rosPath,
    invalidGlobalVariablesVariable,
    operandPath,
    operandStart,
    topicNamesAndFieldsAutocompleteItems,
    topicNamesAutocompleteItems,
    structureTraversalResult,
    structures,
    validTypes,
    operandNoMultiSlices,
    globalVariables,
    supportsMathModifiers,
    supportsStreamModifiers,
    knownFrames,
    topicsByName,
  ]);
  const { autocompleteItems, autocompleteFilterText } = operandAutocomplete;
  const autocompleteRange = useMemo(
    () => ({
      start: operandAutocomplete.autocompleteRange.start + operandStart,
      end: operandAutocomplete.autocompleteRange.end + operandStart,
    }),
    [operandAutocomplete.autocompleteRange, operandStart],
  );

  const orderedAutocompleteItems = useMemo(() => {
    if (prioritizedDatatype == undefined) {
      return autocompleteItems;
    }

    const result = _.partition(
      autocompleteItems,
      (item: string) => topicsByName.get(item)?.schemaName === prioritizedDatatype,
    ).flat();

    return result;
  }, [autocompleteItems, prioritizedDatatype, topicsByName]);

  const hasFilter = path.includes("{");
  const enumValues = useMemo(
    () => (hasFilter ? enumValuesByDatatypeAndField(datatypes) : {}),
    [datatypes, hasFilter],
  );

  const foundIssue = useMemo((): PathIssue | undefined => {
    if (path.length === 0 || isOtherText || (supportsNumbers && isNumber(path))) {
      return undefined;
    }
    const syntaxError = messagePathSyntaxError(path);
    if (syntaxError != undefined || !wholePath) {
      return { error: syntaxError ?? { message: "Invalid path" } };
    }
    if (isExpression && !supportsMathModifiers) {
      return { error: { message: "Expressions are not supported here" } };
    }
    const modifierError = unsupportedModifierProblem(wholePath, {
      supportsMathModifiers,
      supportsStreamModifiers,
    });
    if (modifierError != undefined) {
      return { error: modifierError };
    }
    if (expressionIssue?.error != undefined) {
      return expressionIssue;
    }
    // Nothing to check against until a data source has topics
    const expressionWarning = topics.length > 0 ? expressionIssue : undefined;
    if (disableAutocomplete) {
      return expressionWarning;
    }
    // Not `topic`: that is the topic of the operand being typed, unknown in `(/a.x)`
    const structureOf = ({ topicName }: { topicName: string }) =>
      structures[topicsByName.get(topicName)?.schemaName ?? ""];
    if (!isExpression) {
      const structure = structureOf(wholePath);
      const options = { streamModifiers: supportsStreamModifiers };
      const error = structure
        ? fieldProblem(wholePath, structure, validTypes, options)
        : certainProblem(wholePath.messagePath, options);
      if (error != undefined) {
        return { error };
      }
    }
    const argProblem = modifierArgProblem(path, wholePath, topicsByName, structures);
    if (argProblem) {
      return { error: argProblem };
    }
    const [part] = wholePath.messagePath;
    for (const operand of part?.type === "expression"
      ? expressionPaths(part.expression)
      : [wholePath]) {
      const structure = structureOf(operand);
      const error = structure && enumNameProblem(operand.messagePath, structure, enumValues);
      if (error) {
        return { error };
      }
    }
    if (invalidGlobalVariablesVariable) {
      const { variableName, loc: start } = invalidGlobalVariablesVariable;
      const closestVariable = closestName(variableName, Object.keys(globalVariables));
      return {
        error: {
          message: `Unknown variable $${variableName}`,
          loc: { start, end: start + 1 + variableName.length },
          fix: closestVariable != undefined ? `$${closestVariable}` : undefined,
        },
      };
    }
    if (isExpression) {
      return expressionWarning;
    }
    const missing =
      topics.length > 0 ? missingData(wholePath, topicsByName, structures, validTopics) : undefined;
    return missing && { warning: missing };
  }, [
    path,
    isOtherText,
    supportsNumbers,
    supportsMathModifiers,
    supportsStreamModifiers,
    disableAutocomplete,
    wholePath,
    isExpression,
    expressionIssue,
    topics.length,
    topicsByName,
    structures,
    validTypes,
    validTopics,
    invalidGlobalVariablesVariable,
    globalVariables,
    enumValues,
  ]);
  const issue = useMemo(
    (): PathIssue | undefined =>
      foundIssue?.error
        ? { error: withWorkingFix(path, foundIssue.error) }
        : foundIssue && { warning: withWorkingFix(path, foundIssue.warning) },
    [foundIssue, path],
  );

  const correction = useMemo(() => {
    const found = issue?.error ?? issue?.warning;
    if (disableAutocomplete || !found?.loc || found.fix == undefined) {
      return undefined;
    }
    const { start, end } = found.loc;
    const typed = path.slice(start, end);
    const isAtEnd = end === path.length;
    // The list completes a name that is only unfinished
    if (isAtEnd && found.fix.startsWith(typed)) {
      return undefined;
    }
    const meant = meantText(path, found);
    const value = path.slice(0, start) + found.fix + path.slice(end);
    const [before, after] = [
      path.slice(0, autocompleteRange.start),
      path.slice(autocompleteRange.end),
    ];
    return {
      value,
      item:
        value.startsWith(before) && value.endsWith(after)
          ? value.slice(before.length, value.length - after.length)
          : undefined,
      cursor: start + found.fix.length,
      label:
        meant != undefined ? (
          <span>
            Did you mean <strong>{meant}</strong>?
          </span>
        ) : (
          "Add spaces around the operator"
        ),
      // A topic that is not in the data now may still be right
      isCertain: issue?.error != undefined,
    };
  }, [disableAutocomplete, issue, path, autocompleteRange]);

  const problem = issue?.error;
  const renderPath = useCallback(
    (value: string) => (
      <HighlightedMessagePath
        path={value}
        problem={problem && (problem.loc ?? { start: 0, end: value.length })}
      />
    ),
    [problem],
  );

  return (
    <Autocomplete
      data-testid="MessagePathInput"
      className={classes.root}
      variant={variant}
      items={orderedAutocompleteItems}
      disabled={props.disabled}
      readOnly={props.readOnly}
      renderItem={
        autocompleteType === "topicName"
          ? renderMessagePathItem
          : operandAutocomplete.isModifierNames === true
            ? renderModifierItem
            : undefined
      }
      renderValue={renderPath}
      filterText={autocompleteFilterText}
      value={path}
      onBeforeInput={typeOverClosingBrace}
      onChange={onChange}
      onSelect={(value, autocomplete) => {
        onSelect(value, autocomplete, autocompleteType, autocompleteRange);
      }}
      onSelectCorrection={(autocomplete) => {
        // The correction is in the input already. There may be more to fix or add after it
        const cursor = correction?.cursor;
        if (cursor != undefined) {
          setTimeout(() => {
            autocomplete.setSelectionRange(cursor, cursor);
          }, 0);
        }
      }}
      hasError={problem != undefined}
      errorText={problem && problemText(path, problem)}
      warningText={issue?.warning && problemText(path, issue.warning)}
      correction={correction}
      placeholder={
        placeholder != undefined && placeholder !== "" ? placeholder : "/some/topic.msgs[0].field"
      }
    />
  );
});
