// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  expressionParts,
  filterComparisons,
  filterOfExpression,
  filterToExpression,
  isListFunction,
  isRange,
  mapExpression,
  mapFilterComparisons,
  MessagePath,
  MessagePathFilter,
  MessagePathPart,
  MessagePathProblem,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
  modifierResultStructure,
  resultOfList,
} from "@digitalis/message-path";
import { closestName } from "@digitalis/suite-base/util/closestName";
import { enumValuesByDatatypeAndField, SHARED_VALUE } from "@digitalis/suite-base/util/enums";

import { structureField, traverseStructure } from "./messagePathsForDatatype";

type EnumValues = ReturnType<typeof enumValuesByDatatypeAndField>;

/** The field a filter compares, and its constants by value */
function comparedField(
  filter: MessagePathFilter,
  structureItem: MessagePathStructureItem | undefined,
  enumValues: EnumValues,
): { item?: MessagePathStructureItem; constants?: Record<string, string> } {
  let container = structureItem;
  for (const name of filter.path.slice(0, -1)) {
    container = container?.structureType === "message" ? container.nextByName[name] : undefined;
  }
  const field = filter.path.at(-1);
  return container == undefined || field == undefined
    ? {}
    : {
        item: container.structureType === "message" ? container.nextByName[field] : undefined,
        constants: enumValues[container.datatype]?.[field],
      };
}

function resolveEnumFilter(
  filter: MessagePathFilter,
  structureItem: MessagePathStructureItem | undefined,
  enumValues: EnumValues,
): MessagePathFilter {
  const { item, constants = {} } = comparedField(filter, structureItem, enumValues);
  const entry = Object.entries(constants).find(([, name]) => name === filter.value);
  // An unknown name keeps `isEnum`, so the filter matches nothing, unless it is another field
  return entry ? { ...filter, value: constantValue(entry[0], item), isEnum: false } : filter;
}

/** A constant as its field has it, as filters don't compare texts with numbers */
function constantValue(
  text: string,
  item: MessagePathStructureItem | undefined,
): bigint | number | string | boolean {
  const type = item?.structureType === "primitive" ? item.primitiveType : undefined;
  if (type === "string") {
    return text;
  }
  if (type === "bool") {
    return text === "true" || text === "1";
  }
  const number = Number(text);
  return /^-?\d+$/.test(text) && !Number.isSafeInteger(number)
    ? BigInt(text)
    : Number.isNaN(number)
      ? text
      : number;
}

/** A bare word in a filter that is no constant of the field, so the filter matches nothing. */
export function enumNameProblem(
  messagePath: readonly MessagePathPart[],
  structure: MessagePathStructureItem,
  enumValues: EnumValues,
): MessagePathProblem | undefined {
  for (const [index, part] of messagePath.entries()) {
    if (part.type !== "filter") {
      continue;
    }
    const { structureItem } = traverseStructure(structure, messagePath.slice(0, index));
    for (const comparison of filterComparisons(part)) {
      const { value, valueLoc: start } = comparison;
      if (comparison.isEnum !== true || typeof value !== "string") {
        continue;
      }
      const loc = { start, end: start + value.length };
      const { item, constants } = comparedField(comparison, structureItem, enumValues);
      if (constants) {
        const names = Object.values(constants);
        if (!names.includes(value)) {
          return names.includes(SHARED_VALUE)
            ? {
                message: `${value} is unknown or shares its value with another constant. Use the number`,
                loc,
              }
            : { message: `Unknown constant ${value}`, loc, fix: closestName(value, names) };
        }
      } else if (
        structureItem?.structureType === "message" &&
        structureField(structureItem, value)
      ) {
        continue; // another field
      } else if (item?.structureType === "primitive" && item.primitiveType === "string") {
        return { message: "Text needs quotes", loc, fix: `"${value}"` };
      }
    }
  }
  return undefined;
}

/** `{x>y}` compares with the constant `y` of `x`, or else with the field `y` */
function resolveFilter(
  filter: MessagePathFilter,
  item: MessagePathStructureItem | undefined,
  enumValues: EnumValues,
): MessagePathFilter {
  const resolved = mapFilterComparisons(filter, (comparison) =>
    comparison.isEnum === true ? resolveEnumFilter(comparison, item, enumValues) : comparison,
  );
  const comparesFields = filterComparisons(resolved).some(
    (comparison) =>
      comparison.isEnum === true &&
      item?.structureType === "message" &&
      comparedField(comparison, item, enumValues).constants == undefined &&
      structureField(item, comparison.value as string) != undefined,
  );
  if (!comparesFields) {
    return resolved;
  }
  return filterOfExpression(filterToExpression(resolved), resolved);
}

/**
 * Replace bare enum names in filters, like `{status==MOVING}`, with the constant values from the
 * topic's schema, and mark functions that take each value of a slice, like `.length()` of texts.
 */
export function resolveEnumNamesInPath(
  path: MessagePath,
  structures: Record<string, MessagePathStructureItemMessage>,
  enumValues: EnumValues,
  schemaName: string | undefined,
): MessagePath {
  const expressionPart = path.messagePath[0];
  if (expressionPart?.type === "expression") {
    // Filters of operands on the path's own topic, like `/a.items[:]{kind==CAR}.v * 2`
    const expression = mapExpression(expressionPart.expression, (operand) =>
      operand.kind === "path" && operand.topicName === path.topicName
        ? { ...operand, ...resolveEnumNamesInPath(operand, structures, enumValues, schemaName) }
        : operand,
    );
    return {
      ...path,
      messagePath: [{ ...expressionPart, expression }, ...path.messagePath.slice(1)],
    };
  }
  const messagePath = path.messagePath;
  if (!hasEnumNames(messagePath) && !messagePath.some(isListFunction)) {
    return path;
  }
  const structure = schemaName != undefined ? structures[schemaName] : undefined;
  return { ...path, messagePath: resolveParts(messagePath, structure, enumValues) };
}

function hasEnumNames(parts: readonly MessagePathPart[]): boolean {
  return parts.some(
    (part) =>
      part.type === "filter" &&
      (part.expression
        ? hasEnumNames(expressionParts(part.expression))
        : filterComparisons(part).some((comparison) => comparison.isEnum === true)),
  );
}

function resolveParts(
  parts: readonly MessagePathPart[],
  structure: MessagePathStructureItem | undefined,
  enumValues: EnumValues,
): MessagePathPart[] {
  let item = structure;
  let isSelected = false; // whether `item` is each of several values
  return parts.map((part): MessagePathPart => {
    switch (part.type) {
      case "name":
        item = item?.structureType === "message" ? item.nextByName[part.name] : undefined;
        break;
      case "slice":
        item = item?.structureType === "array" ? item.next : undefined;
        isSelected ||= isRange(part);
        break;
      case "modifier": {
        const input = item;
        // Another spelling takes the whole slice, whatever it gives
        item =
          input && (!isSelected || part.isCall === true)
            ? modifierResultStructure(part, input)
            : undefined;
        if (!input || !isSelected || !isListFunction(part)) {
          return part;
        }
        const takesEach = item != undefined;
        if (!takesEach) {
          item = resultOfList(part, input);
          isSelected = false;
        }
        return { ...part, takesEach };
      }
      case "expression":
        // The schema does not describe modifier results
        item = undefined;
        break;
      case "filter": {
        if (!part.expression) {
          return resolveFilter(part, item, enumValues);
        }
        const expression = mapExpression(part.expression, (node) =>
          node.kind === "path"
            ? { ...node, messagePath: resolveParts(node.messagePath, item, enumValues) }
            : node,
        );
        return { ...part, expression };
      }
    }
    return part;
  });
}
