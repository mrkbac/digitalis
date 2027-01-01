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

import type { FrameTarget } from "./frames";

export type PrimitiveType =
  | "bool"
  | "int8"
  | "uint8"
  | "int16"
  | "uint16"
  | "int32"
  | "uint32"
  | "int64"
  | "uint64"
  | "float32"
  | "float64"
  | "string";

export type OperatorType = "==" | "!=" | "<=" | ">=" | "<" | ">";

/** Offsets in the parsed text, `end` exclusive. */
export type SourceRange = { start: number; end: number };

/** What is wrong with a path, and where in its text. */
export type MessagePathProblem = {
  message: string;
  /** Missing if it concerns the whole path */
  loc?: SourceRange;
  /** What was probably meant instead of the text at `loc` */
  fix?: string;
};

export type MessagePathFilter = {
  type: "filter";
  path: readonly string[];
  /**
   * Functions of the compared value: `{x.@abs<2}`, or of the filtered value itself: `{@norm<2}`.
   * A name is a field of what the function before it gives: `{@in("map").z<2}`.
   */
  modifiers?: readonly (MessagePathModifier | MessagePathName)[];
  /** `null` matches a missing field with `==`, a present one with `!=` */
  value?: number | string | bigint | boolean | null | { variableName: string; startLoc: number };
  nameLoc: number;
  valueLoc: number;
  repr: string; // the original string representation of the filter
  /** Where it was read, with its braces; missing on filters combined by `logic` */
  loc?: SourceRange;
  /**
   * Missing for a bare field like `{enabled}`: incomplete on its own (matches nothing), a truth
   * test inside `not`, `and` or `or`.
   */
  operator?: OperatorType;
  /** `value` is a bare enum constant name like `MOVING`, to be resolved against the schema */
  isEnum?: boolean;
  /**
   * Combines other filters, e.g. `{a==1 or not b}`; `path` is then empty and `value` unset.
   * `not` has one operand, `and` and `or` two.
   */
  logic?: { op: "and" | "or" | "not"; operands: readonly MessagePathFilter[] };
  /**
   * What must be true, if it is more than comparisons of fields with values: `{x - 1<y}`; `path` is
   * then empty and `value` unset. Its paths without a topic (`topicName` is "") start at the
   * filtered value, with a field or a function.
   */
  expression?: MessagePathExpression;
};

export type MessagePathName = {
  type: "name";
  /** Referenced field name */
  name: string;
  /**
   * Original spelling of the field name in the input message path (for accurate reproduction in
   * autocomplete and string length)
   */
  repr: string;
  /** Where it was read, see `SourceRange`; missing on parts not made by the parser */
  loc?: SourceRange;
};

type MessagePathSlice = {
  type: "slice";
  start: number | { variableName: string; startLoc: number };
  end: number | { variableName: string; startLoc: number };
  /** Where it was read, see `SourceRange`; missing on parts not made by the parser */
  loc?: SourceRange;
};

// A parsed version of paths.
/** A global variable reference, filled in before evaluation. */
export type MessagePathVariable = { variableName: string; startLoc: number };

/**
 * A field of another topic, e.g. `/other.data` in `/topic.data.@sub(/other.data)`. Evaluated with
 * the value from that topic's message received last at or before the modified message.
 */
export type MessagePathTopicArg = {
  topicName: string;
  /** Field names, and array indexes (negative from the end) as numbers */
  path: readonly (string | number)[];
};

/** A text in quotes, e.g. the frame in `.@in("map")` */
export type MessagePathTextArg = {
  text: string;
  /** Where the transforms to that frame come from, once filled in like a variable */
  target?: FrameTarget;
};

/**
 * A modifier argument: a number, a text, a field path relative to the modified value, a variable,
 * or a field of another topic.
 */
export type MessagePathModifierArg =
  | number
  | Readonly<MessagePathTextArg>
  | readonly string[]
  | Readonly<MessagePathVariable>
  | Readonly<MessagePathTopicArg>
  | Readonly<MessagePathValueArg>;

/** What an argument is when it is no number, field or text: a list or a boolean of a variable */
export type MessagePathValueArg = { value: unknown };

/** A per-message modifier like `.abs()`, `.mul(2)` or, in the older spelling, `.@abs`. */
export type MessagePathModifier = {
  type: "modifier";
  /**
   * Written as `.abs()` or `abs(x)`, not as `.@abs`. Only matters after a slice in an expression:
   * `(/a.b[:] * 2).max()` takes each value, as in FoxQL, and `(/a.b[:] * 2).@max` all of them.
   */
  isCall?: true;
  /**
   * After a slice, whether it takes each value, like `.length()` of texts, or all of them, like that
   * of messages. Set when the schema is known; else the values tell.
   */
  takesEach?: boolean;
  name: string;
  args: readonly MessagePathModifierArg[];
  /** Original spelling without the `.` or `.@` before it, e.g. `mul(2)` */
  repr: string;
  /** Where it was read, see `SourceRange`; missing on parts not made by the parser */
  loc?: SourceRange;
};

export type MessagePathBinaryOperator =
  | OperatorType
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "**"
  | "and"
  | "or";

/**
 * An expression over fields, e.g. `/motor.commanded - /motor.measured`. Operands on the path's own
 * topic read the current message; operands on other topics are plain field paths read like
 * `MessagePathTopicArg`s.
 */
export type MessagePathExpression =
  | {
      kind: "literal";
      /** Undefined for an unset variable, which yields no value */
      value: number | bigint | string | boolean | null | undefined;
    }
  | { kind: "variable"; variableName: string; startLoc: number }
  | {
      kind: "path";
      topicName: string;
      topicNameRepr: string;
      topicLoc?: SourceRange;
      messagePath: readonly MessagePathPart[];
    }
  | { kind: "unary"; op: "-" | "+" | "not"; operand: MessagePathExpression }
  | {
      kind: "binary";
      op: MessagePathBinaryOperator;
      left: MessagePathExpression;
      right: MessagePathExpression;
    }
  | {
      /** `(a - b).abs()`, `ypr(a).yaw` or `[1, 2][0]` */
      kind: "modified";
      expression: MessagePathExpression;
      modifiers: readonly MessagePathStep[];
      /** Offset just after the closing parenthesis */
      end: number;
    }
  | {
      /**
       * A function of several values, like `atan2(y, x)`. `a.sub(b)` is one too if `b` is more than
       * a constant; otherwise a function is a modifier of its first argument.
       */
      kind: "call";
      name: string;
      args: readonly MessagePathExpression[];
      loc?: SourceRange;
    }
  | { kind: "array"; items: readonly MessagePathExpression[] };

/** The whole expression of a path; always its first part. */
export type MessagePathExpressionPart = {
  type: "expression";
  expression: MessagePathExpression;
  /** Original spelling, without a trailing time-series modifier */
  repr: string;
  /** Where it was read, see `SourceRange`; missing on parts not made by the parser */
  loc?: SourceRange;
};

/** What can follow a value */
export type MessagePathStep =
  | MessagePathName
  | MessagePathSlice
  | MessagePathFilter
  | MessagePathModifier;

export type MessagePathPart = MessagePathStep | MessagePathExpressionPart;

export type MessagePath = {
  /**
   * Referenced topic name; for an expression the first topic it reads, or "" if it reads none, like
   * `2 * 4`
   */
  topicName: string;
  /**
   * Original spelling of the topic name in the input message path (for accurate reproduction in
   * autocomplete and string length). Empty for an expression, whose part holds the whole text.
   */
  topicNameRepr: string;
  /** Where the topic was read; missing for an expression, whose operands have their own */
  topicLoc?: SourceRange;
  messagePath: readonly MessagePathPart[];
  /**
   * Time-series modifier like `.@derivative`, computed across messages. Per-message modifiers
   * before it are part of `messagePath`.
   */
  modifier?: string;
  /** Where `modifier` was read */
  modifierLoc?: SourceRange;
  /** The values are unwrapped before `modifier`, as in `.@unwrap.@derivative` */
  unwrapFirst?: true;
  /** Scalar modifiers applied to the result of `modifier`, e.g. `.@abs` in `.@derivative.@abs` */
  modifiersAfter?: readonly MessagePathModifier[];
  /**
   * Math on the result of `modifier` and `modifiersAfter`, like `x * 3.6` of
   * `/a.b.derivative() * 3.6`, where `x` is a path without a topic and parts.
   */
  mathAfter?: MessagePathExpression;
  /** The `target`s of its `.@in("map")`, see `enterMessage` */
  frameTargets?: readonly FrameTarget[];
};

// "Structure items" are a more useful version of `datatypes`. They can be
// easily traversed to either validate message paths or generate message paths.
export type MessagePathStructureItemMessage = {
  structureType: "message";
  nextByName: {
    [key: string]: MessagePathStructureItem;
  };
  datatype: string;
  /** May have more fields than listed, all numbers: a point, whose fields only the data tells */
  isOpen?: boolean;
  /** A position in a known frame, which `.@in("map")` gives in another one */
  isInFrame?: boolean;
};
type MessagePathStructureItemArray = {
  structureType: "array";
  next: MessagePathStructureItem;
  datatype: string;
};
export type MessagePathStructureItemPrimitive = {
  structureType: "primitive";
  primitiveType: PrimitiveType;
  datatype: string;
};
export type MessagePathStructureItem =
  | MessagePathStructureItemMessage
  | MessagePathStructureItemArray
  | MessagePathStructureItemPrimitive;
