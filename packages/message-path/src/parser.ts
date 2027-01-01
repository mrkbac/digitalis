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
  MessagePathStep,
  OperatorType,
} from "./types";

const COMPARISONS = ["==", "!=", ">=", "<=", ">", "<"] as const satisfies OperatorType[];

// Words that are never a bare field or enum name in filters, nor a topic in expressions
const KEYWORDS = ["true", "false", "null", "and", "or", "not"];

/** Functions that take several values, and have no first one that the others change */
const PREFIX_FUNCTIONS = ["array", "atan2", "hypot", "concat"];

/** Functions whose arguments are values. In others, a bare name is a field of the changed value. */
const VALUE_FUNCTIONS = [
  ...["add", "sub", "mul", "div", "gradient", "contains", "starts_with", "ends_with"],
  ...PREFIX_FUNCTIONS,
];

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

/** The arguments of a function; those that are more than a constant are expressions */
type CallArg = MessagePathModifierArg | { expression: MessagePathExpression };
type Call = MessagePathModifier & { allArgs?: readonly CallArg[] };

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
  /** In any filter */
  #isInBraces = false;

  public constructor(text: string) {
    this.#text = text;
  }

  public parse(): ParseAttempt {
    // Alone, a path may also have a topic that reads as something else in an expression: `2d/scan.x`
    const isConstant =
      NUMBER.test(this.#text.replace(/^-/, "")) ||
      /^(?:true|false|null)$/.test(this.#text.toLowerCase());
    const result =
      (isConstant ? undefined : this.#whole(() => this.#path(/[\w/-]+/y))) ??
      this.#whole(() => this.#spacedExpression());
    return result
      ? { result, offset: this.#text.length, unclosed: undefined }
      : { result, offset: this.#furthest, unclosed: this.#unclosed };
  }

  /** What `rule` reads if that is the whole text */
  #whole<T>(rule: () => T): T | undefined {
    this.#pos = 0;
    this.#open.length = 0;
    this.#isInFilter = false;
    this.#isInBraces = false;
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
    return this.#match(/\s*/y);
  }

  /** `option` with spaces around it. Reads nothing if it isn't there. */
  #spacedWord<T extends string>(options: readonly T[]): T | undefined {
    const start = this.#pos;
    if (this.#spaces() !== "") {
      for (const option of options) {
        const wordStart = this.#pos;
        if (this.#oneOf([option]) != undefined || this.#keyword(option)) {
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

  /** `AND` for `and` */
  #keyword(word: string): boolean {
    const text = this.#text.slice(this.#pos, this.#pos + word.length);
    const isKeyword = KEYWORDS.includes(word) && text.toLowerCase() === word;
    this.#pos += isKeyword ? word.length : 0;
    return isKeyword;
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

  /** `12` as a bigint, to keep int64 precision, or `-3.25`; also `007`, for older filters */
  #signedNumber(): bigint | number {
    const sign = this.#match(/[+-]?/y);
    const number = this.#match(/0\d+(?![\w.])/y);
    const value = number !== "" ? BigInt(number) : this.#number();
    return sign === "-" ? -value : value;
  }

  /** `'hi'` or `"hi"`. Older filters have no escapes, as in `"C:\data"`, which is none. */
  #string(): string {
    const start = this.#pos;
    const depth = this.#open.length;
    const quote = this.#text[start]!;
    try {
      return this.#escapedString(quote);
    } catch (error: unknown) {
      if (!this.#isInBraces || !(error instanceof ParseError)) {
        throw error;
      }
    }
    this.#pos = start;
    this.#open.length = depth;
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
    unquoted.lastIndex = start;
    const call = unquoted.exec(this.#text)?.[0] ?? "";
    // `norm(x)`, and `"a".upper()`, where a quoted topic would have a field
    if (this.#text[start + call.length] === "(" || this.#isTextWithFunction()) {
      this.#fail(start + call.length);
    }
    const topicName = this.#name(unquoted);
    const end = this.#pos;
    if (end === start) {
      this.#fail();
    }
    const topicNameRepr = this.#text.slice(start, end);
    const path = { kind: "path", topicName, topicNameRepr, topicLoc: { start, end } } as const;
    return this.#withCalls({ ...path, messagePath: [] }, this.#steps());
  }

  #isTextWithFunction(): boolean {
    return /^"(?:[^"\\]|\\.)*"\.[\w-]+\(/.test(this.#text.slice(this.#pos));
  }

  /** `path` with `steps` after it; functions of several values become expressions around it */
  #withCalls(
    path: Extract<MessagePathExpression, { kind: "path" }>,
    steps: readonly (MessagePathStep | Call)[],
  ): MessagePathExpression {
    const index = steps.findIndex((step) => step.type === "modifier" && "allArgs" in step);
    return index < 0
      ? { ...path, messagePath: [...path.messagePath, ...steps] }
      : this.#withSteps(
          { ...path, messagePath: [...path.messagePath, ...steps.slice(0, index)] },
          steps.slice(index),
          0,
        );
  }

  /** `value` with `steps` after it */
  #withSteps(
    value: MessagePathExpression,
    steps: readonly (MessagePathStep | Call)[],
    end: number,
  ): MessagePathExpression {
    let result = value;
    let plain: MessagePathStep[] = [];
    const add = () => {
      if (plain.length > 0) {
        result = { kind: "modified", expression: result, modifiers: plain, end };
        plain = [];
      }
    };
    for (const step of steps) {
      if (step.type === "modifier" && "allArgs" in step && step.allArgs) {
        add();
        const { name, allArgs, loc } = step;
        result = { kind: "call", name, args: [result, ...allArgs.map(argExpression)], loc };
      } else {
        plain.push(step);
      }
    }
    add();
    return result;
  }

  /** What follows a value. A final `.` adds an empty name, so autocomplete shows the fields. */
  #steps({ mayIndex = false } = {}): (MessagePathStep | Call)[] {
    const steps: (MessagePathStep | Call)[] = [];
    for (;;) {
      const start = this.#pos;
      const next = this.#text[start];
      if (next === "{") {
        steps.push(this.#filter());
      } else if (next === "[" && (mayIndex || steps.length > 0)) {
        steps.push(this.#slice());
      } else if (next !== ".") {
        this.#expected();
        return steps;
      } else if (this.#text[start + 1] === "@") {
        steps.push(this.#modifier());
      } else if (this.#isCall(start + 1)) {
        steps.push(this.#call());
      } else {
        this.#pos++;
        const name = this.#name(/[\w-]+/y);
        const end = this.#pos;
        steps.push({
          type: "name",
          name,
          repr: this.#text.slice(start + 1, end),
          loc: { start: name === "" && end === start + 1 ? start : start + 1, end },
        });
        this.#expected();
        if (end === start + 1) {
          return steps;
        }
      }
    }
  }

  /** Whether a name and an opening parenthesis are at `offset` */
  #isCall(offset: number): boolean {
    const name = /[\w-]+\(/y;
    name.lastIndex = offset;
    return name.test(this.#text);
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
  #slice(): MessagePathStep {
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
    const wasInBraces = this.#isInBraces;
    this.#isInBraces = true;
    let filter: MessagePathFilter | undefined;
    try {
      filter = this.#fieldFilter();
    } catch (error: unknown) {
      if (!(error instanceof ParseError)) {
        throw error;
      }
      this.#pos = start;
      this.#open.length = depth;
      filter = this.#expressionFilter();
    }
    this.#isInBraces = wasInBraces;
    return filter;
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
      this.#spaces();
      const operator = this.#oneOf(COMPARISONS);
      if (operator == undefined) {
        const combined = this.#filterOr();
        this.#spaces();
        return combined;
      }
      this.#spaces();
      const comparison = this.#comparisonFilter([], operator, nameLoc);
      this.#spaces();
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
    if (this.#match(/not\s+(?![\s=!<>])/iy) !== "") {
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
    const isQuoted = /["`]/.test(this.#text[start]!);
    if (!modifiers && path.length === 1 && !isQuoted && KEYWORDS.includes(path[0]!)) {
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
    const fieldName = () => this.#name(/[\w-]+/y) || this.#fail();
    if (this.#text[this.#pos] === "@") {
      modifiers.push(this.#filterModifier("@"));
    } else if (this.#text[this.#pos] !== "." || !this.#isCall(this.#pos + 1)) {
      // `{abs(x)<2}` is an expression
      path.push(this.#isCall(this.#pos) ? this.#fail() : fieldName());
    }
    while (this.#text[this.#pos] === ".") {
      if (this.#text[this.#pos + 1] === "@") {
        modifiers.push(this.#filterModifier(".@"));
      } else if (this.#isCall(this.#pos + 1)) {
        const call = this.#call();
        modifiers.push("allArgs" in call ? this.#fail(call.loc?.start) : call);
      } else if (modifiers.length > 0) {
        const start = ++this.#pos;
        const name = fieldName();
        const end = this.#pos;
        modifiers.push({
          type: "name",
          name,
          repr: this.#text.slice(start, end),
          loc: { start, end },
        });
      } else {
        this.#pos++;
        path.push(fieldName());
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
      return { value: this.#string() };
    }
    if (next === "$") {
      return { value: this.#variable() };
    }
    const word = this.#match(/[a-zA-Z_]\w*(?!\w*\()/y);
    if (word === "") {
      return { value: this.#signedNumber() };
    }
    if (word.toLowerCase() === "null") {
      return { value: null };
    }
    return word === "true" || word === "false"
      ? { value: word === "true" }
      : { value: word, isEnum: true };
  }

  // Modifiers

  /** `.@abs` or `.@mul(2, $scale)`; the name may be empty, for autocomplete */
  #modifier(prefix: "@" | ".@" = ".@"): MessagePathModifier {
    const start = this.#pos;
    this.#require(prefix);
    const name = this.#match(/[\w-]+/y);
    const args: MessagePathModifierArg[] = [];
    let repr = name;
    if (/^\(\s*\)/.test(this.#text.slice(this.#pos, this.#pos + 2))) {
      this.#pos += 2;
      repr += "()";
    } else if (this.#text[this.#pos] === "(") {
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
      return { text: this.#string() };
    }
    if (/[\d.+-]/.test(next)) {
      return Number(this.#signedNumber());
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

  /** `.abs()` or `.sub(/a.y)` */
  #call(): Call {
    const start = this.#pos++;
    const nameStart = this.#pos;
    const name = this.#id();
    const allArgs = this.#callArgs(name);
    const repr = this.#text.slice(nameStart, this.#pos);
    const loc = { start, end: this.#pos };
    return { type: "modifier", name, isCall: true, repr, loc, ...splitArgs(allArgs) };
  }

  /** `(2, $b)`; an argument that is more than a constant is an expression */
  #callArgs(name: string): CallArg[] {
    return this.#list("(", ")", () => {
      const start = this.#pos;
      const takesFields = !VALUE_FUNCTIONS.includes(name);
      try {
        const arg =
          takesFields || /["'$\d.+-]/.test(this.#text[start] ?? "")
            ? this.#modifierArg()
            : undefined;
        const end = this.#pos;
        this.#spaces();
        const isEnd = this.#text[this.#pos] === "," || this.#text[this.#pos] === ")";
        this.#pos = end;
        if (arg != undefined && isEnd && !(typeof arg === "object" && "topicName" in arg)) {
          return arg;
        }
      } catch (error: unknown) {
        if (!(error instanceof ParseError)) {
          throw error;
        }
      }
      this.#pos = start;
      return { expression: this.#expression() };
    });
  }

  /** Items with commas in between, and maybe one at the end */
  #list<T>(open: string, close: string, item: () => T): T[] {
    return this.#enclosed(open, close, () => {
      const items: T[] = [];
      this.#spaces();
      while (this.#text[this.#pos] !== close) {
        items.push(item());
        this.#spaces();
        if (this.#oneOf([","]) == undefined) {
          break;
        }
        this.#spaces();
      }
      return items;
    });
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
    if (this.#match(/not\s+/iy) !== "") {
      return { kind: "unary", op: "not", operand: this.#logicalNot() };
    }
    const left = this.#additive();
    const op = this.#isInFilter
      ? this.#compactComparison()
      : this.#spacedWord<OperatorType>(COMPARISONS);
    if (op == undefined) {
      return left;
    }
    return { kind: "binary", op, left, right: this.#additive() };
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
        return this.#withFunctions({ kind: "variable", ...this.#variable() });
      case "'":
        return this.#withFunctions({ kind: "literal", value: this.#string() });
      case '"':
        // `"/my topic".x`: a quoted topic needs a field, else it is a string
        if (
          !this.#isTextWithFunction() &&
          /"(?:[^"\\]|\\["\\])*"[.{]/y.test(this.#text.slice(start))
        ) {
          break;
        }
        return this.#withFunctions({ kind: "literal", value: this.#string() });
      case "[":
        return this.#withFunctions({
          kind: "array",
          items: this.#list("[", "]", () => this.#expression()),
        });
      default:
        if (/\d/.test(next) || /^\.\d/.test(this.#text.slice(start, start + 2))) {
          return { kind: "literal", value: this.#number() };
        }
    }
    if (this.#isCall(start) && /[a-zA-Z_]/.test(next)) {
      return this.#prefixCall();
    }
    const word = this.#match(/[a-zA-Z_][\w/-]*/y).toLowerCase();
    if (word === "null") {
      return { kind: "literal", value: null };
    }
    if (word === "true" || word === "false") {
      return { kind: "literal", value: word === "true" };
    }
    if (KEYWORDS.includes(word)) {
      this.#fail(start + word.length);
    }
    this.#pos = start;
    return this.#isInFilter ? this.#relativePath() : this.#path(/[a-zA-Z_/][\w/-]*/y);
  }

  /** `x.@abs` or `@norm` of the filtered value. A name with a slash is a topic. */
  #relativePath(): MessagePathExpression {
    const start = this.#pos;
    const path = { kind: "path", topicName: "", topicNameRepr: "", messagePath: [] } as const;
    if (this.#text[start] === "@") {
      return this.#withCalls(path, [this.#modifier("@"), ...this.#steps()]);
    }
    if (this.#text[start] === "." && this.#isCall(start + 1)) {
      return this.#withCalls(path, this.#steps());
    }
    const name = this.#name(/[a-zA-Z_/][\w/-]*/y);
    const end = this.#pos;
    if (end === start) {
      this.#fail();
    }
    const repr = this.#text.slice(start, end);
    if (name.includes("/")) {
      this.#pos = start;
      return this.#path(/[\w/-]+/y);
    }
    return this.#withCalls(path, [
      { type: "name", name, repr, loc: { start, end } },
      ...this.#steps({ mayIndex: true }),
    ]);
  }

  /** `atan2(y, x)`, or `abs(x)`, which is `(x).abs()` */
  #prefixCall(): MessagePathExpression {
    const start = this.#pos;
    const name = this.#id();
    const args = this.#list("(", ")", () => this.#expression());
    const loc = { start, end: this.#pos };
    const [first, ...others] = args;
    if (first == undefined) {
      this.#fail(loc.end - 1);
    }
    if (PREFIX_FUNCTIONS.includes(name)) {
      return this.#withFunctions({ kind: "call", name, args, loc });
    }
    const allArgs = others.map((expression) => constantArg(expression) ?? { expression });
    const call: Call = {
      type: "modifier",
      name,
      isCall: true,
      repr: `${name}(${allArgs.map(argText).join(", ")})`,
      loc,
      ...splitArgs(allArgs),
    };
    return this.#withFunctions(this.#withSteps(first, [call], loc.end), this.#pos);
  }

  /** `value` and what follows it, like `.abs()` or `[0]` */
  #withFunctions(value: MessagePathExpression, end = this.#pos): MessagePathExpression {
    const steps = this.#steps({ mayIndex: true });
    // `abs(x).degrees()` is one value with two functions
    const isJoined = value.kind === "modified" && !steps.some((step) => "allArgs" in step);
    return isJoined
      ? { ...value, modifiers: [...value.modifiers, ...steps] }
      : this.#withSteps(value, steps, end);
  }

  /** `(a - b)`, and the functions after it */
  #group(): MessagePathExpression {
    const expression = this.#enclosed("(", ")", () => this.#spacedExpression());
    const end = this.#pos;
    const steps = this.#steps({ mayIndex: true });
    // `((a - b).@abs)` keeps its outer group, so the source up to `end` stays balanced
    if (steps.length === 0) {
      return expression.kind === "modified"
        ? { kind: "modified", expression, modifiers: [], end }
        : expression;
    }
    return this.#withSteps(expression, steps, end);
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

/** The arguments of a call as those of a modifier, or as expressions if one is no constant */
function splitArgs(allArgs: readonly CallArg[]): Pick<Call, "args" | "allArgs"> {
  const args = allArgs.filter(
    (arg): arg is MessagePathModifierArg => typeof arg !== "object" || !("expression" in arg),
  );
  return args.length === allArgs.length ? { args } : { args: [], allArgs };
}

/** `expression` as an argument of a modifier, if it is a number, a text or a variable */
function constantArg(expression: MessagePathExpression): MessagePathModifierArg | undefined {
  if (expression.kind === "unary" && expression.op === "-") {
    const value = constantArg(expression.operand);
    return typeof value === "number" ? -value : undefined;
  }
  if (expression.kind === "variable") {
    return { variableName: expression.variableName, startLoc: expression.startLoc };
  }
  const value = expression.kind === "literal" ? expression.value : undefined;
  return typeof value === "string"
    ? { text: value }
    : typeof value === "number" || typeof value === "bigint"
      ? Number(value)
      : undefined;
}

function argText(arg: CallArg): string {
  return typeof arg === "number"
    ? String(arg)
    : "text" in arg
      ? String(JSON.stringify(arg.text))
      : "variableName" in arg
        ? `$${arg.variableName}`
        : "";
}

function argExpression(arg: CallArg): MessagePathExpression {
  if (typeof arg === "number") {
    return { kind: "literal", value: arg };
  }
  if ("expression" in arg) {
    return arg.expression;
  }
  if ("variableName" in arg) {
    return { kind: "variable", ...arg };
  }
  if ("text" in arg) {
    return { kind: "literal", value: arg.text };
  }
  const names = "topicName" in arg || "value" in arg ? [] : arg;
  return {
    kind: "path",
    topicName: "",
    topicNameRepr: "",
    messagePath: names.map((name) => ({ type: "name", name, repr: name })),
  };
}
