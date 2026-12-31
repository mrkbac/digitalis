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
  MessagePathBinaryOperator,
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathModifierArg,
  MessagePathName,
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

export type ParseAttempt = {
  /** Undefined if the text does not parse */
  result: MessagePathExpression | undefined;
  /** How far the text could be read: the offset of the error, or the end if more is missing */
  offset: number;
  /** Where the innermost bracket or quote still open at the end of the text was opened */
  unclosed: number | undefined;
};

class ParseError extends Error {}

/**
 * A path like `/some/topic.field[0:2]{id==1}.@abs`, or an expression over paths like
 * `/motor.commanded - /motor.measured` or `/imu.status == "ready"`. Binary operators need spaces
 * around them: `-` and `/` are also part of names.
 */
export function parsePath(text: string): ParseAttempt {
  return new PathParser(text).parse();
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
  /** In an expression in a filter, whose paths start with a field */
  #isInFilter = false;

  public constructor(text: string) {
    this.#text = text;
  }

  public parse(): ParseAttempt {
    // Alone, a path may also have a topic that reads as something else in an expression: `2d/scan.x`
    const result =
      this.#whole(() => this.#path(/[\w/-]+/y)) ?? this.#whole(() => this.#spacedExpression());
    return result
      ? { result, offset: this.#text.length, unclosed: undefined }
      : { result, offset: this.#furthest, unclosed: this.#unclosed };
  }

  /** What `rule` reads if that is the whole text */
  #whole<T>(rule: () => T): T | undefined {
    this.#pos = 0;
    this.#open.length = 0;
    this.#isInFilter = false;
    try {
      const result = rule();
      if (this.#pos === this.#text.length) {
        return result;
      }
      this.#expected();
    } catch (error: unknown) {
      // RangeError: nested too deeply
      if (!(error instanceof ParseError || error instanceof RangeError)) {
        throw error;
      }
    }
    return undefined;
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

  // Paths

  /** A topic, quoted or read by `unquoted`, and the parts after it */
  #path(unquoted: RegExp): MessagePathExpression {
    const start = this.#pos;
    const topicName = this.#name(unquoted);
    const end = this.#pos;
    if (end === start) {
      this.#fail();
    }
    return {
      kind: "path",
      topicName,
      topicNameRepr: this.#text.slice(start, end),
      topicLoc: { start, end },
      messagePath: this.#messagePath(),
    };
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
        const name = this.#name(/[\w-]+/y);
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

  /** A quoted name, or what `unquoted` reads, which may be nothing */
  #name(unquoted: RegExp): string {
    switch (this.#text[this.#pos]) {
      case '"':
        return this.#quotedName();
      case "`":
        return this.#backtickName();
      default:
        return this.#match(unquoted);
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

  #filter(): MessagePathFilter {
    const start = this.#pos;
    const depth = this.#open.length;
    try {
      return this.#fieldFilter();
    } catch (error: unknown) {
      if (!(error instanceof ParseError)) {
        throw error;
      }
    }
    this.#pos = start;
    this.#open.length = depth;
    return this.#expressionFilter();
  }

  /** `{x - 1<y}`: like an expression, but its comparisons need no spaces */
  #expressionFilter(): MessagePathFilter {
    const start = this.#pos;
    const wasInFilter = this.#isInFilter;
    this.#isInFilter = true;
    const expression = this.#enclosed("{", "}", () => this.#spacedExpression());
    this.#isInFilter = wasInFilter;
    // `{(a)}`: a value alone is not a truth test
    if (["path", "literal", "variable"].includes(expression.kind)) {
      this.#fail(this.#pos - 1);
    }
    const nameLoc = start + 1;
    const repr = this.#text.slice(nameLoc, this.#pos - 1);
    const loc = { start, end: this.#pos };
    return { type: "filter", path: [], expression, nameLoc, valueLoc: nameLoc, repr, loc };
  }

  /**
   * `{path==value}`, with functions `{path.@abs<2}`, `{@norm<2}` or `{@in("map").z<2}`, a bare field `{path}`, several of these joined by `not`, `and` and `or` (in
   * that precedence), or an unfinished `{}` or `{==0}` for autocomplete.
   */
  #fieldFilter(): MessagePathFilter {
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
    const field = this.#filterField();
    const { path, modifiers } = field;
    const end = this.#pos;
    this.#spaces();
    const operator = this.#oneOf(COMPARISONS);
    if (operator != undefined) {
      this.#spaces();
      return { ...field, ...this.#comparisonFilter(path, operator, start) };
    }
    if (!modifiers && path.length === 1 && KEYWORDS.includes(path[0]!)) {
      this.#fail();
    }
    this.#pos = end;
    const repr = this.#text.slice(start, end);
    return { type: "filter", ...field, nameLoc: start, valueLoc: start, repr };
  }

  /** What a filter compares: a field, and functions of it or of the filtered value itself */
  #filterField(): Pick<MessagePathFilter, "path" | "modifiers"> {
    const path: string[] = [];
    const modifiers: (MessagePathModifier | MessagePathName)[] = [];
    if (this.#text[this.#pos] === "@") {
      modifiers.push(this.#filterModifier("@"));
    } else {
      path.push(this.#id());
    }
    while (this.#text[this.#pos] === ".") {
      if (this.#text[this.#pos + 1] === "@") {
        modifiers.push(this.#filterModifier(".@"));
      } else if (modifiers.length > 0) {
        const start = ++this.#pos;
        const name = this.#id();
        modifiers.push({ type: "name", name, repr: name, loc: { start, end: this.#pos } });
      } else {
        this.#pos++;
        path.push(this.#id());
      }
    }
    this.#expected();
    return modifiers.length > 0 ? { path, modifiers } : { path };
  }

  #filterModifier(prefix: "@" | ".@"): MessagePathModifier {
    const modifier = this.#modifier(prefix);
    // A filter has no message to pair another topic's value with
    if (modifier.args.some((arg) => typeof arg === "object" && "topicName" in arg)) {
      this.#fail(modifier.loc?.start);
    }
    return modifier;
  }

  /** The filter whose value starts here. */
  #comparisonFilter(
    path: readonly string[],
    operator: OperatorType,
    nameLoc: number,
  ): MessagePathFilter {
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
  #modifier(prefix: "@" | ".@" = ".@"): MessagePathModifier {
    const start = this.#pos;
    this.#require(prefix);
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
   * A number, a variable, a text in quotes, a field path relative to the modified value, or a field
   * of another topic like `/other/topic.data`
   */
  #modifierArg(): MessagePathModifierArg {
    const next = this.#text[this.#pos] ?? "";
    if (next === "$") {
      return this.#variable();
    }
    if (next === '"' || next === "'") {
      return { text: this.#plainString(next) };
    }
    if (/[\d-]/.test(next)) {
      return Number(this.#integerOrDecimal());
    }
    if (next !== "/") {
      return this.#simplePath();
    }
    if (this.#isInFilter) {
      this.#fail(); // as in `#filterModifier`
    }
    const topicName = this.#match(/[\w/-]+/y);
    this.#require(".");
    return { topicName, path: this.#simplePath() };
  }

  // Expressions

  #spacedExpression(): MessagePathExpression {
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
    for (let op; (op = this.#spacedWord(operators));) {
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
    const op = this.#isInFilter
      ? this.#compactComparison()
      : this.#spacedWord<OperatorType>(COMPARISONS);
    if (op == undefined) {
      return left;
    }
    // `x == null`: whether `x` is missing
    const isNull = (op === "==" || op === "!=") && this.#match(/null(?![\w-])/y) !== "";
    const right = isNull ? ({ kind: "literal", value: null } as const) : this.#additive();
    return { kind: "binary", op, left, right };
  }

  /** A comparison with or without spaces around it. Reads nothing if it isn't there. */
  #compactComparison(): OperatorType | undefined {
    const start = this.#pos;
    this.#spaces();
    const op = this.#oneOf(COMPARISONS);
    if (op == undefined) {
      this.#pos = start;
    } else {
      this.#spaces();
    }
    return op;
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
    return this.#isInFilter ? this.#relativePath() : this.#path(/[a-zA-Z_/][\w/-]*/y);
  }

  /** `x.@abs` or `@norm` of the filtered value. A name with a slash is a topic. */
  #relativePath(): MessagePathExpression {
    const start = this.#pos;
    const parts: MessagePathPart[] = [];
    if (this.#text[start] === "@") {
      parts.push(this.#modifier("@"));
    } else {
      const name = this.#name(/[a-zA-Z_/][\w/-]*/y);
      const end = this.#pos;
      if (end === start) {
        this.#fail();
      }
      if (name.includes("/")) {
        this.#pos = start;
        return this.#path(/[\w/-]+/y);
      }
      parts.push({
        type: "name",
        name,
        repr: this.#text.slice(start, end),
        loc: { start, end },
      });
      if (this.#text[end] === "[") {
        parts.push(this.#slice());
      }
    }
    for (const part of this.#messagePath()) {
      parts.push(part);
    }
    return { kind: "path", topicName: "", topicNameRepr: "", messagePath: parts };
  }

  /** `(a - b)`, and the modifiers after it */
  #group(): MessagePathExpression {
    const expression = this.#enclosed("(", ")", () => this.#spacedExpression());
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
