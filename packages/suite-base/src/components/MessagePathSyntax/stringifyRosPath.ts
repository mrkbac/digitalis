// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  isFilterVariable,
  MessagePathFilter,
  MessagePathPart,
  MessagePath,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";

type SlicePart = number | { variableName: string; startLoc: number };

type Slice = {
  start: SlicePart;
  end: SlicePart;
};

/**
 * Return the string representation of the ros path
 */
export function stringifyMessagePath(path: Immutable<MessagePath>): string {
  return (
    path.topicNameRepr +
    path.messagePath.map(stringifyMessagePathPart).join("") +
    (path.modifier ? `.@${path.modifier}` : "") +
    (path.modifiersAfter ?? []).map(stringifyMessagePathPart).join("")
  );
}

function stringifyMessagePathPart(part: Immutable<MessagePathPart>): string {
  switch (part.type) {
    case "name":
      return `.${part.repr}`;
    case "filter":
      return filterToString(part);
    case "slice":
      return sliceToString(part);
    case "modifier":
      return `.@${part.repr}`;
    case "expression":
      return part.repr;
  }
  return "";
}

function sliceToString(slice: Immutable<Slice>): string {
  if (typeof slice.start === "number" && typeof slice.end === "number") {
    if (slice.start === slice.end) {
      return `[${slice.start}]`;
    }
    if (slice.start === 0) {
      return `[:${slice.end === Infinity ? "" : slice.end}]`;
    }
    return `[${slice.start === Infinity ? "" : slice.start}:${
      slice.end === Infinity ? "" : slice.end
    }]`;
  }

  const startStr = slicePartToString(slice.start);
  const endStr = slicePartToString(slice.end);
  if (startStr === endStr) {
    return `[${startStr}]`;
  }

  return `[${startStr}:${endStr}]`;
}

function slicePartToString(slicePart: Immutable<SlicePart>): string {
  if (typeof slicePart === "number") {
    if (slicePart === Infinity) {
      return "";
    }
    return String(slicePart);
  }

  return `$${slicePart.variableName}`;
}

function filterToString(filter: Immutable<MessagePathFilter>): string {
  if (filter.logic != undefined) {
    // From the operands, not `repr`: filled-in variables must change the string
    return `{${logicToString(filter)}}`;
  }
  if (isFilterVariable(filter.value)) {
    return `{${filter.repr}}`;
  }

  return `{${filter.path.join(".")}${filter.operator}${
    typeof filter.value === "bigint" ? filter.value.toString() : JSON.stringify(filter.value)
  }}`;
}

const PRECEDENCE = { or: 0, and: 1, not: 2 };

/**
 * A filter inside `not`, `and` or `or`, in parentheses where it binds looser than needed:
 * `minPrecedence` is that of the operator it is an operand of, one more on the right of `and` and
 * `or` (they group from the left).
 */
function logicToString(filter: Immutable<MessagePathFilter>, minPrecedence = 0): string {
  const { logic } = filter;
  if (logic == undefined) {
    return comparisonToString(filter);
  }
  const precedence = PRECEDENCE[logic.op];
  const text =
    logic.op === "not"
      ? `not ${logicToString(logic.operands[0]!, precedence)}`
      : `${logicToString(logic.operands[0]!, precedence)} ${logic.op} ${logicToString(logic.operands[1]!, precedence + 1)}`;
  return precedence < minPrecedence ? `(${text})` : text;
}

function comparisonToString(filter: Immutable<MessagePathFilter>): string {
  const field = filter.path.join(".");
  if (filter.operator == undefined) {
    return field; // a bare field, a truth test
  }
  const { value } = filter;
  const valueText = isFilterVariable(value)
    ? `$${value.variableName}`
    : typeof value === "bigint"
      ? value.toString()
      : filter.isEnum === true && typeof value === "string"
        ? value
        : JSON.stringify(value);
  return `${field}${filter.operator}${valueText}`;
}
