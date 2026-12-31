// SPDX-License-Identifier: MPL-2.0

import {
  LinkableField,
  evaluateExpression,
  parseFieldText,
  renameInExpression,
} from "./expression";

const NUMBER: LinkableField = { input: "number" };
const RGB: LinkableField = { input: "rgb" };
const RGBA: LinkableField = { input: "rgba" };

describe("evaluateExpression", () => {
  const variables = { a: 6, "a-1": 100, b: 4, name: "x", color: "red", clear: "#ff000080" };

  it.each([
    ["$a", 6],
    ["$a / 2 + 1", 4],
    ["2*($a+$b)", 20],
    ["10 - 4 - 3", 3],
    ["-$a * -2", 12],
    ["1.5e1 + .5", 15.5],
    // The longest name that exists, else a minus
    ["$a-1", 100],
    ["$b-1", 3],
    ["$b-$a", -2],
  ])("calculates %s", (expression, value) => {
    expect(evaluateExpression(expression, NUMBER, variables)).toEqual({ value });
  });

  it.each([
    ["$missing", "There is no variable $missing"],
    ["$toString", "There is no variable $toString"],
    ["$name", "$name is not a number"],
    ["$a / 0", "The result is not a number"],
    ["$a /", "The formula is not finished"],
    ["($a", "A closing ) is missing"],
    ["$a $b", "“$b” does not fit here"],
    ["$", "Write the name of a variable after $"],
  ])("explains what is wrong with %s", (expression, error) => {
    expect(evaluateExpression(expression, NUMBER, variables)).toEqual({ error });
  });

  it("keeps to the limits and decimals of the field", () => {
    expect(evaluateExpression("$a", { input: "number", max: 5 }, variables)).toEqual({ value: 5 });
    expect(evaluateExpression("$a / 9", { input: "number", precision: 2 }, variables)).toEqual({
      value: 0.67,
    });
  });

  it("gives colors the way the field stores them", () => {
    expect(evaluateExpression("$color", RGB, variables)).toEqual({ value: "#ff0000" });
    expect(evaluateExpression("$color", RGBA, variables)).toEqual({ value: "#ff0000ff" });
    expect(evaluateExpression("$clear", RGBA, variables)).toEqual({ value: "#ff000080" });
    expect(evaluateExpression("$a", RGB, variables)).toEqual({ error: "$a is not a color" });
    expect(evaluateExpression("$color / 2", RGB, variables)).toEqual({
      error: "A color takes one variable, like $color",
    });
  });
});

describe("parseFieldText", () => {
  const variables = { decay: 10 };

  it.each(["$d = 20", "d = 20", "$d=40/2"])("creates a variable from %s", (text) => {
    expect(parseFieldText(text, NUMBER, variables)).toEqual({
      kind: "create",
      name: "d",
      value: 20,
      expression: "$d",
    });
  });

  it("creates a color variable", () => {
    expect(parseFieldText("$c = #f80", RGB, variables)).toEqual({
      kind: "create",
      name: "c",
      value: "#ff8800",
      expression: "$c",
    });
  });

  it("links formulas, adding a forgotten $", () => {
    expect(parseFieldText("decay / 2", NUMBER, variables)).toEqual({
      kind: "link",
      expression: "$decay / 2",
    });
  });

  it("links a variable that doesn't exist yet", () => {
    expect(parseFieldText("$later * 2", NUMBER, variables)).toEqual({
      kind: "link",
      expression: "$later * 2",
    });
  });

  it.each([
    ["$a-$b", "$a-$b"],
    ["$a-(1+2)", "$a-(1+2)"],
    ["$a-.5", "$a-.5"],
    ["$x-$y", "$x-$y"],
    ["$my-var", "$my-var"],
    ["5-a", "5-$a"],
    ["a-b", "$a-$b"],
    ["-a", "-$a"],
    ["2e3*a", "2e3*$a"],
  ])("links %s, written without spaces", (text, expression) => {
    expect(parseFieldText(text, NUMBER, { a: 1, b: 2 })).toEqual({ kind: "link", expression });
  });

  it("calculates plain numbers without a link", () => {
    expect(parseFieldText("20 / 8", NUMBER, variables)).toEqual({ kind: "value", value: 2.5 });
    expect(parseFieldText("20", { input: "number", max: 5 }, variables)).toEqual({
      kind: "value",
      value: 5,
    });
  });

  it.each([
    ["$d = $decay * 2", "A variable holds a plain value, not a formula"],
    ["12 = 3", "The name of a variable needs a letter"],
    ["$d =", "The formula is not finished"],
    ["foo / 2", "There is no variable foo"],
    ["$decay /", "The formula is not finished"],
    ["$later /", "The formula is not finished"],
  ])("refuses %s", (text, error) => {
    const parsed = parseFieldText(text, NUMBER, variables);
    expect(parsed.kind).toBe("error");
    expect(parsed).toHaveProperty("error", error);
  });
});

it("renames only the variable meant", () => {
  const variables = { a: 1, ab: 2, "a-b": 3 };
  expect(renameInExpression("$a + $ab + $a-b + $a-1", { from: "a", to: "z" }, variables)).toBe(
    "$z + $ab + $a-b + $z-1",
  );
});
