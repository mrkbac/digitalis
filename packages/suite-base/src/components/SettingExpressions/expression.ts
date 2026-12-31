// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { Immutable, SettingsTreeFieldValue } from "@digitalis/suite";
import type { EditorSettingsTreeField } from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { parseColor, toHex6, toHex8 } from "@digitalis/suite-base/util/parseColor";

/** A field that can take its value from variables. */
export type LinkableField = Extract<
  SettingsTreeFieldValue,
  { input: "number" | "slider" | "rgb" | "rgba" }
>;

export type ExpressionResult = { value: number | string } | { error: string };

/** What the text typed into a field asks for. */
export type FieldText =
  | { kind: "value"; value: number | string }
  | { kind: "link"; expression: string }
  | { kind: "create"; name: string; value: number | string; expression: string }
  | { kind: "error"; error: string };

class ExpressionError extends Error {}

export function isLinkable(
  field: Immutable<EditorSettingsTreeField> | undefined,
): field is Immutable<EditorSettingsTreeField & LinkableField> {
  return (
    field?.input === "number" ||
    field?.input === "slider" ||
    field?.input === "rgb" ||
    field?.input === "rgba"
  );
}

const isColorField = (field: Immutable<LinkableField>) =>
  field.input === "rgb" || field.input === "rgba";

/**
 * The variable at the start of `text`, which follows a `$`. Names may hold a "-" as in message
 * paths, so in `$a-1` the longest name that exists is meant: `a-1`, else `a`.
 */
function variableNameAt(text: string, variables: GlobalVariables): string {
  const longest = /^[\w-]*/.exec(text)![0];
  let name = longest;
  while (!Object.hasOwn(variables, name)) {
    const dash = name.lastIndexOf("-");
    if (dash < 0) {
      return /^\w*/.exec(text)![0];
    }
    name = name.slice(0, dash);
  }
  return name;
}

/** Numbers, `$variables`, `+ - * /` and parentheses. Throws an ExpressionError. */
function calculate(text: string, variables: GlobalVariables): number {
  let pos = 0;
  const peek = () => {
    while (/\s/.test(text[pos] ?? "")) {
      pos++;
    }
    return text[pos];
  };

  const operand = (): number => {
    const char = peek();
    if (char === "-" || char === "+") {
      pos++;
      return char === "-" ? -operand() : operand();
    }
    if (char === "(") {
      pos++;
      const value = sum();
      if (peek() !== ")") {
        throw new ExpressionError("A closing ) is missing");
      }
      pos++;
      return value;
    }
    if (char === "$") {
      const name = variableNameAt(text.slice(pos + 1), variables);
      pos += 1 + name.length;
      if (name === "") {
        throw new ExpressionError("Write the name of a variable after $");
      }
      return numberOf(name, variables);
    }
    const number = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(text.slice(pos))?.[0];
    if (number != undefined) {
      pos += number.length;
      return Number(number);
    }
    const word = /^[a-z_]\w*/i.exec(text.slice(pos))?.[0];
    if (word != undefined) {
      throw new ExpressionError(`There is no variable ${word}`);
    }
    throw new ExpressionError(
      char == undefined ? "The formula is not finished" : `“${text.slice(pos)}” is not a number`,
    );
  };
  const product = (): number => {
    let value = operand();
    for (let char = peek(); char === "*" || char === "/"; char = peek()) {
      pos++;
      const right = operand();
      value = char === "*" ? value * right : value / right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    for (let char = peek(); char === "+" || char === "-"; char = peek()) {
      pos++;
      const right = product();
      value = char === "+" ? value + right : value - right;
    }
    return value;
  };

  const result = sum();
  if (peek() != undefined) {
    throw new ExpressionError(`“${text.slice(pos)}” does not fit here`);
  }
  if (!Number.isFinite(result)) {
    throw new ExpressionError("The result is not a number");
  }
  return result;
}

function valueOf(name: string, variables: GlobalVariables) {
  const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
  if (value == undefined) {
    throw new ExpressionError(`There is no variable $${name}`);
  }
  return value;
}

function numberOf(name: string, variables: GlobalVariables): number {
  const value = valueOf(name, variables);
  if (typeof value !== "number") {
    throw new ExpressionError(`$${name} is not a number`);
  }
  return value;
}

/** `text` as the field stores a color, or undefined if it is none. */
function toFieldColor(text: string, field: Immutable<LinkableField>): string | undefined {
  const color = parseColor(text);
  return color.isValid() ? (field.input === "rgba" ? toHex8(color) : toHex6(color)) : undefined;
}

function evaluateColor(
  expression: string,
  field: Immutable<LinkableField>,
  variables: GlobalVariables,
): string {
  const name = /^\$([\w-]+)$/.exec(expression.trim())?.[1];
  if (name == undefined) {
    throw new ExpressionError("A color takes one variable, like $color");
  }
  const value = valueOf(name, variables);
  const color = typeof value === "string" ? toFieldColor(value, field) : undefined;
  if (color == undefined) {
    throw new ExpressionError(`$${name} is not a color`);
  }
  return color;
}

/** Keeps a number within what the field takes, like typing it there does. */
function limit(value: number, field: Immutable<LinkableField>): number {
  if (field.input !== "number" && field.input !== "slider") {
    return value;
  }
  const limited = _.clamp(value, field.min ?? -Infinity, field.max ?? Infinity);
  return field.input === "number" && field.precision != undefined
    ? _.round(limited, field.precision)
    : limited;
}

function attempt<T>(run: () => T): T | { error: string } {
  try {
    return run();
  } catch (error) {
    if (error instanceof ExpressionError) {
      return { error: error.message };
    }
    throw error;
  }
}

/** The plain value `expression` gives `field`. */
export function evaluateExpression(
  expression: string,
  field: Immutable<LinkableField>,
  variables: GlobalVariables,
): ExpressionResult {
  return attempt(() => ({
    value: isColorField(field)
      ? evaluateColor(expression, field, variables)
      : limit(calculate(expression, variables), field),
  }));
}

/** Whether the field already has `value`, however it writes a color. */
export function hasFieldValue(field: Immutable<LinkableField>, value: number | string): boolean {
  return (
    field.value === value ||
    (isColorField(field) &&
      typeof field.value === "string" &&
      toFieldColor(field.value, field) === value)
  );
}

/** Adds the `$` to names of variables written without it. */
function withDollars(text: string, variables: GlobalVariables): string {
  return text.replace(/\$[\w-]*|(?<![\w.])[a-z_][\w-]*/gi, (match) => {
    const word = match.replace("$", "");
    const name = variableNameAt(word, variables);
    // The rest is another operand, such as `-b` in `a-b`
    return Object.hasOwn(variables, name)
      ? `$${name}${withDollars(word.slice(name.length), variables)}`
      : match;
  });
}

/** Reads what was typed into `field`: a value, a formula with variables, or `$name = value`. */
export function parseFieldText(
  typed: string,
  field: Immutable<LinkableField>,
  variables: GlobalVariables,
): FieldText {
  const text = typed.trim();
  const isColor = isColorField(field);
  const assignment = /^\$?([\w-]+)\s*=(.*)$/.exec(text);
  const parsed = attempt((): FieldText => {
    if (assignment) {
      const [, name, right] = assignment as unknown as [string, string, string];
      if (!/[a-z_]/i.test(name)) {
        throw new ExpressionError("The name of a variable needs a letter");
      }
      if (right.includes("$")) {
        throw new ExpressionError("A variable holds a plain value, not a formula");
      }
      const value = isColor ? toFieldColor(right, field) : calculate(right, {});
      if (value == undefined) {
        throw new ExpressionError(`“${right.trim()}” is not a color`);
      }
      return { kind: "create", name, value, expression: `$${name}` };
    }
    if (isColor) {
      const color = toFieldColor(text, field);
      return color != undefined
        ? { kind: "value", value: color }
        : { kind: "link", expression: withDollars(text, variables) };
    }
    const expression = withDollars(text, variables);
    return expression.includes("$")
      ? { kind: "link", expression }
      : { kind: "value", value: limit(calculate(expression, {}), field) };
  });
  if ("error" in parsed && !("kind" in parsed)) {
    return { kind: "error", error: parsed.error };
  }
  // A variable that doesn't exist yet, or isn't a number right now, can still become one
  const problem =
    parsed.kind === "link" ? formulaProblem(parsed.expression, field, variables) : undefined;
  return problem != undefined ? { kind: "error", error: problem } : parsed;
}

/** Why a formula can't give a value, whatever its variables are. */
function formulaProblem(
  expression: string,
  field: Immutable<LinkableField>,
  variables: GlobalVariables,
): string | undefined {
  const words = [...expression.matchAll(/\$([\w-]+)/g)].map((match) => match[1]!);
  const names = words.map((word) => variableNameAt(word, variables));
  const problem = problemWithNames(expression, field, names);
  // `$a-b` can also be one variable that doesn't exist yet
  return problem != undefined && problemWithNames(expression, field, words) != undefined
    ? problem
    : undefined;
}

function problemWithNames(
  expression: string,
  field: Immutable<LinkableField>,
  names: readonly string[],
): string | undefined {
  // Not 1, so that `1 / ($a - $b)` doesn't divide by zero
  const placeholder = (i: number) => (isColorField(field) ? "#000000" : Math.SQRT2 + i);
  const variables = Object.fromEntries(names.map((name, i) => [name, placeholder(i)]));
  const result = evaluateExpression(expression, field, variables);
  return "error" in result ? result.error : undefined;
}

/** `expression` after the variable `from` got the name `to`. */
export function renameInExpression(
  expression: string,
  { from, to }: { from: string; to: string },
  variables: GlobalVariables,
): string {
  return expression.replace(/\$([\w-]+)/g, (match, word: string) =>
    variableNameAt(word, variables) === from ? `$${to}${word.slice(from.length)}` : match,
  );
}
