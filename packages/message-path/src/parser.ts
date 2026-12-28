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

import type {
  MessagePath,
  MessagePathBinaryOperator,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathModifierArg,
  MessagePathPart,
  OperatorType,
} from "./types";

const COMPARISONS = ["==", "!=", ">=", "<=", ">", "<"] as const satisfies OperatorType[];

// Words that are never a bare field or enum name in filters, nor a topic in expressions
const CONSTANTS = ["true", "false", "null"];
const KEYWORDS = [...CONSTANTS, "and", "or", "not"];

const ESCAPES: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

const DIGITS = /\d(?:_?\d)*/.source;
const DECIMAL_DIGITS = `(?:0|[1-9](?:_?\\d)*)`;
// Decimal (`1_000`, `0.5`, `.5`, `1e-6`), or an integer in hex, binary or octal
const NUMBER = new RegExp(
  `^(?:0[xX][\\da-fA-F](?:_?[\\da-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|` +
    `(?:${DECIMAL_DIGITS}|${DECIMAL_DIGITS}?\\.${DIGITS})(?:[eE][+-]?${DIGITS})?)$`,
);
// The longest text a number could start with, so an error points past it
const NUMBER_START = new RegExp(
  `0(?:[xX](?:[\\da-fA-F]+_?)*|[bB](?:[01]+_?)*|[oO](?:[0-7]+_?)*)|` +
    `${DECIMAL_DIGITS}?_?(?:\\.(?:${DIGITS}_?)?)?(?:(?<=\\d)[eE][+-]?(?:${DIGITS}_?)?)?`,
  "y",
);

export type ParseAttempt<T> = {
  /** Undefined if the text does not parse */
  result: T | undefined;
  /** How far the text could be read: the offset of the error, or the end if more is missing */
  offset: number;
  /** Where the innermost bracket or quote still open at the end of the text was opened */
  unclosed: number | undefined;
};

class ParseError extends Error {}

/** `/some/topic.field[0:2]{id==1}.@abs` */
export function parsePlainPath(text: string): ParseAttempt<MessagePath> {
  return new PathParser(text).run((parser) => parser.plainPath());
}

/**
 * `/motor.commanded - /motor.measured` or `/imu.status == "ready"`. Binary operators need spaces
 * around them: `-` and `/` are also part of names.
 */
export function parsePathExpression(text: string): ParseAttempt<MessagePathExpression> {
  return new PathParser(text).run((parser) => parser.wholeExpression());
}

/**
 * Recursive descent, one method per rule. An alternative that doesn't match reports how far it got
 * (`#expected`), so an error is shown where the text stops making sense in every reading of it.
 */
class PathParser {
  readonly #text: string;
  #pos = 0;
  /** Offsets of the brackets and quotes around `#pos` */
  readonly #open: number[] = [];
  #furthest = 0;
  #unclosed: number | undefined;

  public constructor(text: string) {
    this.#text = text;
  }

  public run<T>(rule: (parser: PathParser) => T): ParseAttempt<T> {
    let result: T | undefined;
    try {
      result = rule(this);
      if (this.#pos < this.#text.length) {
        this.#fail();
      }
    } catch (error: unknown) {
      // RangeError: nested too deeply
      if (!(error instanceof ParseError || error instanceof RangeError)) {
        throw error;
      }
      return { result: undefined, offset: this.#furthest, unclosed: this.#unclosed };
    }
    return { result, offset: this.#text.length, unclosed: undefined };
  }

  // Reading text

  /** Records that something else than the text at `offset` would have been valid there. */
  #expected(offset = this.#pos): void {
    this.#furthest = Math.max(this.#furthest, offset);
    const opened = this.#open.at(-1);
    if (offset === this.#text.length && opened != undefined) {
      this.#unclosed = Math.max(this.#unclosed ?? 0, opened);
    }
  }

  #fail(offset?: number): never {
    this.#expected(offset);
    throw new ParseError();
  }

  /** Reads what a sticky regex matches here, or nothing. */
  #match(regex: RegExp): string {
    regex.lastIndex = this.#pos;
    const match = regex.exec(this.#text)?.[0] ?? "";
    this.#pos += match.length;
    return match;
  }

  /** Reads one of `options` (longer ones first), or nothing. */
  #oneOf<T extends string>(options: readonly T[]): T | undefined {
    for (const option of options) {
      let length = 0;
      while (length < option.length && this.#text[this.#pos + length] === option[length]) {
        length++;
      }
      if (length === option.length) {
        this.#pos += length;
        return option;
      }
      this.#expected(this.#pos + length);
    }
    return undefined;
  }

  #require(option: string): void {
    if (this.#oneOf([option]) == undefined) {
      this.#fail();
    }
  }

  #spaces(): string {
    return this.#match(/ */y);
  }

  /** `option` with spaces around it. Reads nothing if it isn't there. */
  #spacedWord<T extends string>(options: readonly T[]): T | undefined {
    const start = this.#pos;
    if (this.#spaces() !== "") {
      for (const option of options) {
        const wordStart = this.#pos;
        if (this.#oneOf([option]) != undefined) {
          if (this.#spaces() !== "") {
            return option;
          }
          this.#expected();
        }
        this.#pos = wordStart;
      }
    }
    this.#pos = start;
    this.#expected();
    return undefined;
  }

  /** `open`, what `content` reads, and `close` */
  #enclosed<T>(open: string, close: string, content: () => T): T {
    this.#require(open);
    this.#open.push(this.#pos - open.length);
    const result = content();
    this.#require(close);
    this.#open.pop();
    return result;
  }

  // Names and values

  /** A typical id like `some_thing_123` */
  #id(): string {
    return this.#match(/[\w-]+/y) || this.#fail();
  }

  /** `some.nested.field` */
  #simplePath(): string[] {
    const path = [this.#id()];
    while (this.#oneOf(["."]) != undefined) {
      path.push(this.#id());
    }
    return path;
  }

  #variable(): { variableName: string; startLoc: number } {
    const startLoc = this.#pos;
    this.#require("$");
    return { variableName: this.#match(/[\w-]+/y), startLoc };
  }

  /** `12` as a bigint, to keep int64 precision, or `-3.25` */
  #integerOrDecimal(): bigint | number {
    const digits = this.#match(/-?(?:\d+(?:\.\d*)?)?/y);
    if (!/\d$/.test(digits)) {
      this.#fail();
    }
    return digits.includes(".") ? Number(digits) : BigInt(digits);
  }

  /** `'hi'` or `"hi"` in a filter, without escapes */
  #plainString(quote: string): string {
    return this.#enclosed(quote, quote, () => this.#match(quote === '"' ? /[^"]*/y : /[^']*/y));
  }

  /** Name in double quotes, in which only `\"` and `\\` are escapes */
  #quotedName(): string {
    return this.#enclosed('"', '"', () => {
      const escaped = this.#match(/(?:[^"\\]|\\["\\])*/y);
      if (this.#text[this.#pos] === "\\") {
        this.#fail(this.#pos + 1);
      }
      return escaped.replace(/\\(.)/g, "$1");
    });
  }

  /** Name in backticks like `a.b`; a doubled backtick stands for one, backslashes are literal */
  #backtickName(): string {
    return this.#enclosed("`", "`", () =>
      (this.#match(/(?:[^`]|``)+/y) || this.#fail()).replaceAll("``", "`"),
    );
  }

  #topic(name: () => string): Pick<MessagePath, "topicName" | "topicNameRepr" | "topicLoc"> {
    const start = this.#pos;
    const topicName = name();
    const end = this.#pos;
    return { topicName, topicNameRepr: this.#text.slice(start, end), topicLoc: { start, end } };
  }

  // Plain paths

  public plainPath(): MessagePath {
    const topic = this.#topic(() => {
      switch (this.#text[this.#pos]) {
        case '"':
          return this.#quotedName();
        case "`":
          return this.#backtickName();
        default:
          return this.#match(/[\w/-]+/y) || this.#fail();
      }
    });
    // null, not undefined: what readers of plain paths have always got
    return { ...topic, messagePath: this.#messagePath(), modifier: null as unknown as undefined };
  }

  /** The parts after a topic. A final `.` adds an empty name, so autocomplete shows the fields. */
  #messagePath(): MessagePathPart[] {
    const parts: MessagePathPart[] = [];
    for (;;) {
      const start = this.#pos;
      const next = this.#text[start];
      if (next === "{") {
        parts.push(this.#filter());
      } else if (next !== ".") {
        this.#expected();
        return parts;
      } else if (this.#text[start + 1] === "@") {
        parts.push(this.#modifier());
      } else {
        this.#pos++;
        const name = this.#name();
        const end = this.#pos;
        parts.push({
          type: "name",
          name,
          repr: this.#text.slice(start + 1, end),
          loc: { start: name === "" && end === start + 1 ? start : start + 1, end },
        });
        if (end === start + 1) {
          this.#expected();
          return parts;
        }
        if (this.#text[end] === "[") {
          parts.push(this.#slice());
        } else {
          this.#expected();
        }
      }
    }
  }

  /** A field name, or nothing */
  #name(): string {
    switch (this.#text[this.#pos]) {
      case '"':
        return this.#quotedName();
      case "`":
        return this.#backtickName();
      default:
        return this.#match(/[\w-]+/y);
    }
  }

  /** `[0]`, `[0:10]`, or with either end left out, e.g. `[:]` */
  #slice(): MessagePathPart {
    const loc = this.#pos;
    const range = this.#enclosed("[", "]", () => {
      const start = this.#sliceValue();
      if (this.#oneOf([":"]) != undefined) {
        return { start: start ?? 0, end: this.#sliceValue() ?? Infinity };
      }
      return start == undefined ? this.#fail() : { start, end: start };
    });
    return { type: "slice", ...range, loc: { start: loc, end: this.#pos } };
  }

  #sliceValue(): number | { variableName: string; startLoc: number } | undefined {
    if (this.#text[this.#pos] === "$") {
      return this.#variable();
    }
    const digits = this.#match(/-?\d*/y);
    if (digits === "-") {
      this.#fail();
    }
    this.#expected();
    return digits === "" ? undefined : Number(BigInt(digits));
  }

  // Filters

  /**
   * `{path==value}`, a bare field `{path}`, several of these joined by `not`, `and` and `or` (in
   * that precedence), or an unfinished `{}` or `{==0}` for autocomplete.
   */
  #filter(): MessagePathFilter {
    const start = this.#pos;
    const nameLoc = start + 1;
    const filter = this.#enclosed("{", "}", (): MessagePathFilter => {
      const path = this.#match(/(?:[\w-]+(?:\.[\w-]+)*)?(?=\})/y);
      if (path !== "" || this.#text[nameLoc] === "}") {
        const names = path === "" ? [] : path.split(".");
        return {
          type: "filter",
          path: names,
          value: undefined,
          nameLoc,
          valueLoc: nameLoc,
          repr: path,
        };
      }
      const operator = this.#oneOf(COMPARISONS);
      if (operator == undefined) {
        return this.#filterOr();
      }
      const comparison = this.#comparisonFilter([], operator, nameLoc);
      // Only a named field can be missing
      return comparison.value == undefined ? this.#fail() : comparison;
    });
    // `{(a)}`: a bare field alone is not a truth test
    if (filter.repr.startsWith("(") && !filter.logic && !filter.operator) {
      this.#fail(this.#pos - 1);
    }
    return { ...filter, loc: { start, end: this.#pos } };
  }

  #filterOr(): MessagePathFilter {
    return this.#logicFilter("or", () => this.#logicFilter("and", () => this.#filterNot()));
  }

  #logicFilter(op: "and" | "or", operand: () => MessagePathFilter): MessagePathFilter {
    const start = this.#pos;
    let filter = operand();
    while (this.#spacedWord([op]) != undefined) {
      filter = this.#combinedFilter(op, [filter, operand()], start);
    }
    return filter;
  }

  #combinedFilter(
    op: "and" | "or" | "not",
    operands: MessagePathFilter[],
    start: number,
  ): MessagePathFilter {
    const repr = this.#text.slice(start, this.#pos);
    return {
      type: "filter",
      path: [],
      nameLoc: start,
      valueLoc: start,
      repr,
      logic: { op, operands },
    };
  }

  #filterNot(): MessagePathFilter {
    const start = this.#pos;
    // `not == 1` compares a field named `not`
    if (this.#match(/not +(?![ =!<>])/y) !== "") {
      return this.#combinedFilter("not", [this.#filterNot()], start);
    }
    if (this.#text[start] === "(") {
      const filter = this.#enclosed("(", ")", () => {
        this.#spaces();
        const inner = this.#filterOr();
        this.#spaces();
        return inner;
      });
      return { ...filter, repr: this.#text.slice(start, this.#pos) };
    }
    const path = this.#simplePath();
    const end = this.#pos;
    this.#spaces();
    const operator = this.#oneOf(COMPARISONS);
    if (operator != undefined) {
      this.#spaces();
      return this.#comparisonFilter(path, operator, start);
    }
    if (path.length === 1 && KEYWORDS.includes(path[0]!)) {
      this.#fail();
    }
    this.#pos = end;
    return { type: "filter", path, nameLoc: start, valueLoc: start, repr: path.join(".") };
  }

  /** The filter whose value starts here. */
  #comparisonFilter(path: string[], operator: OperatorType, nameLoc: number): MessagePathFilter {
    const valueLoc = this.#pos;
    const value = this.#filterValue();
    const repr = this.#text.slice(nameLoc, this.#pos);
    return { type: "filter", path, operator, ...value, nameLoc, valueLoc, repr };
  }

  #filterValue(): Pick<MessagePathFilter, "value" | "isEnum"> {
    const next = this.#text[this.#pos];
    if (next === '"' || next === "'") {
      return { value: this.#plainString(next) };
    }
    if (next === "$") {
      return { value: this.#variable() };
    }
    const word = this.#match(/[a-zA-Z_]\w*/y);
    if (word === "") {
      return { value: this.#integerOrDecimal() };
    }
    if (!CONSTANTS.includes(word)) {
      return { value: word, isEnum: true };
    }
    return { value: word === "null" ? null : word === "true" };
  }

  // Modifiers

  /** `.@abs` or `.@mul(2, $scale)`; the name may be empty, for autocomplete */
  #modifier(): MessagePathModifier {
    const start = this.#pos;
    this.#require(".@");
    const name = this.#match(/[\w-]+/y);
    const args: MessagePathModifierArg[] = [];
    let repr = name;
    if (this.#text[this.#pos] === "(") {
      const reprs: string[] = [];
      this.#enclosed("(", ")", () => {
        do {
          this.#spaces();
          const argStart = this.#pos;
          args.push(this.#modifierArg());
          reprs.push(this.#text.slice(argStart, this.#pos));
          this.#spaces();
        } while (this.#oneOf([","]) != undefined);
      });
      repr += `(${reprs.join(", ")})`;
    } else {
      this.#expected();
    }
    return { type: "modifier", name, args, repr, loc: { start, end: this.#pos } };
  }

  /**
   * A number, a variable, a field path relative to the modified value, or a field of another topic
   * like `/other/topic.data`
   */
  #modifierArg(): MessagePathModifierArg {
    const next = this.#text[this.#pos] ?? "";
    if (next === "$") {
      return this.#variable();
    }
    if (/[\d-]/.test(next)) {
      return Number(this.#integerOrDecimal());
    }
    if (next !== "/") {
      return this.#simplePath();
    }
    const topicName = this.#match(/[\w/-]+/y);
    this.#require(".");
    return { topicName, path: this.#simplePath() };
  }

  // Expressions

  public wholeExpression(): MessagePathExpression {
    this.#spaces();
    const expression = this.#expression();
    this.#spaces();
    return expression;
  }

  #expression(): MessagePathExpression {
    return this.#binary(["or"], () => this.#binary(["and"], () => this.#logicalNot()));
  }

  /** `operand operator operand …`, grouped from the left */
  #binary(
    operators: readonly MessagePathBinaryOperator[],
    operand: () => MessagePathExpression,
  ): MessagePathExpression {
    let left = operand();
    for (let op; (op = this.#spacedWord(operators)); ) {
      left = { kind: "binary", op, left, right: operand() };
    }
    return left;
  }

  /** `not` binds looser than comparisons: `not /a.x == 1` is `not (/a.x == 1)`. */
  #logicalNot(): MessagePathExpression {
    if (this.#match(/not +/y) !== "") {
      return { kind: "unary", op: "not", operand: this.#logicalNot() };
    }
    const left = this.#additive();
    const op = this.#spacedWord(COMPARISONS);
    if (op == undefined) {
      return left;
    }
    // `x == null`: whether `x` is missing
    const isNull = (op === "==" || op === "!=") && this.#match(/null(?![\w-])/y) !== "";
    const right = isNull ? ({ kind: "literal", value: null } as const) : this.#additive();
    return { kind: "binary", op, left, right };
  }

  #additive(): MessagePathExpression {
    return this.#binary(["+", "-"], () => this.#binary(["*", "/", "%"], () => this.#unary()));
  }

  /** `-2 ** x` is `-(2 ** x)`; the exponent may be negative: `2 ** -1`. */
  #unary(): MessagePathExpression {
    const sign = this.#oneOf(["-", "+"]);
    if (sign != undefined) {
      this.#spaces();
      return { kind: "unary", op: sign, operand: this.#unary() };
    }
    const base = this.#primary();
    return this.#spacedWord(["**"]) == undefined
      ? base
      : { kind: "binary", op: "**", left: base, right: this.#unary() };
  }

  #primary(): MessagePathExpression {
    const start = this.#pos;
    const next = this.#text[start] ?? "";
    switch (next) {
      case "(":
        return this.#group();
      case "$":
        return { kind: "variable", ...this.#variable() };
      case "'":
        return { kind: "literal", value: this.#escapedString("'") };
      case '"':
        // `"/my topic".x`: a quoted topic needs a field, else it is a string
        if (/"(?:[^"\\]|\\["\\])*"[.{]/y.test(this.#text.slice(start))) {
          break;
        }
        return { kind: "literal", value: this.#escapedString('"') };
      default:
        if (/[\d.]/.test(next)) {
          return { kind: "literal", value: this.#number() };
        }
    }
    const word = this.#match(/[a-zA-Z_][\w-]*/y);
    if (word === "true" || word === "false") {
      return { kind: "literal", value: word === "true" };
    }
    if (KEYWORDS.includes(word)) {
      this.#fail();
    }
    this.#pos = start;
    return { kind: "path", ...this.#pathInExpression() };
  }

  #pathInExpression(): Omit<Extract<MessagePathExpression, { kind: "path" }>, "kind"> {
    const { topicName, topicNameRepr, topicLoc } = this.#topic(() => this.#topicInExpression());
    return { topicName, topicNameRepr, topicLoc, messagePath: this.#messagePath() };
  }

  #topicInExpression(): string {
    switch (this.#text[this.#pos]) {
      case '"':
        return this.#quotedName();
      case "`":
        return this.#backtickName();
      default:
        return this.#match(/[a-zA-Z_/][\w/-]*/y) || this.#fail();
    }
  }

  /** `(a - b)`, and the modifiers after it */
  #group(): MessagePathExpression {
    const expression = this.#enclosed("(", ")", () => this.wholeExpression());
    const end = this.#pos;
    const modifiers: MessagePathModifier[] = [];
    while (this.#text[this.#pos] === ".") {
      modifiers.push(this.#modifier());
    }
    this.#expected();
    // `((a - b).@abs)` keeps its outer group, so the source up to `end` stays balanced
    return modifiers.length === 0 && expression.kind !== "modified"
      ? expression
      : { kind: "modified", expression, modifiers, end };
  }

  /** An exact bigint for integers, else a float */
  #number(): bigint | number {
    const number = this.#match(NUMBER_START);
    if (!NUMBER.test(number)) {
      this.#fail();
    }
    const digits = number.replaceAll("_", "").toLowerCase();
    return /^0[xbo]|^\d+$/.test(digits) ? BigInt(digits) : Number(digits);
  }

  /** String in single or double quotes, with JSON-style escapes (also `\'`) */
  #escapedString(quote: string): string {
    return this.#enclosed(quote, quote, () => {
      const escaped = this.#match(
        quote === '"'
          ? /(?:[^"\\\n]|\\(?:[\\"'/bfnrt]|u[\da-fA-F]{4}))*/y
          : /(?:[^'\\\n]|\\(?:[\\"'/bfnrt]|u[\da-fA-F]{4}))*/y,
      );
      if (this.#text[this.#pos] === "\\") {
        this.#match(/\\(?:u[\da-fA-F]{0,3})?/y);
        this.#fail();
      }
      return escaped.replace(/\\(?:u(.{4})|(.))/g, (_match, code?: string, char?: string) =>
        code != undefined ? String.fromCharCode(parseInt(code, 16)) : (ESCAPES[char!] ?? char!),
      );
    });
  }
}
