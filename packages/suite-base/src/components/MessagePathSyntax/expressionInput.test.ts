// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@digitalis/message-path";

import {
  checkExpressionPath,
  firstOperandTopic,
  groupModifierStart,
  lastOperandStart,
} from "./expressionInput";
import { messagePathStructures } from "./messagePathsForDatatype";

describe("lastOperandStart", () => {
  it.each([
    ["/a.x", 0],
    ["/a.x.@mul(2, 3)", 0],
    ["/a{b == 1}.x", 0],
    ['"/my topic".x', 0],
    ["/a.x - /a.", 7],
    ["/a.x - ", 7],
    ["(/a.x - /a.y) * (/b.", 17],
    ["/a.x * 2 - /a.q.@mul(2, /b.", 11],
    ['/a.s == "x y', 8],
    ["abs(/a.", 4],
    ["hypot(/a.x, /a.", 12],
    ["2 * atan2(/a.y, abs(/a.", 20],
    ["[/a.x, /a.", 7],
    ["/a.x[0", 0],
    ["/a.x.sub(1, 2", 0],
  ])("finds the operand in %s at %d", (path, start) => {
    expect(lastOperandStart(path)).toBe(start);
  });
});

describe("firstOperandTopic", () => {
  it.each([
    ["/a.x", undefined],
    ["/a.x - /b.", "/a"],
    ["(/a.x - /b.", "/a"],
    ["`my topic`.x * 2 - /b.", "my topic"],
    ['"/my topic".x - /b.', "/my topic"],
    ["- /b.", undefined],
    ["abs(/b.", undefined],
    ["hypot(/a.x, /b.", "/a"],
    ["(/a.x - /a.y) * (/b.", "/a"],
  ])("finds the first topic of %s", (path, topic) => {
    expect(firstOperandTopic(path)).toBe(topic);
  });
});

describe("groupModifierStart", () => {
  it.each([
    ["(/a.x - /b.x).@", { start: 14, isWhole: true, operand: "(/a.x - /b.x)" }],
    ["(/a.x - /b.x).@abs.@ro", { start: 19, isWhole: true, operand: "(/a.x - /b.x).@abs" }],
    ["((/a.x + 1).@mul(2).@ab", { start: 20, isWhole: false, operand: "(/a.x + 1).@mul(2)" }],
    ["2 * (/a.x - /b.x).@a", { start: 18, isWhole: false, operand: "(/a.x - /b.x)" }],
    ["(/a.x - /b.x).abs().ro", { start: 20, isWhole: true, operand: "(/a.x - /b.x).abs()" }],
    ["hypot(/a.x, /a.y).", { start: 18, isWhole: true, operand: "hypot(/a.x, /a.y)" }],
    ["/a.x.@mul(2).@a", undefined],
    ["(/a.x - /b.x)", undefined],
    ["(/a.x - /b.x).@abs + /a.@a", undefined],
  ])("finds the function typed in %s", (path, expected) => {
    expect(groupModifierStart(path)).toEqual(expected);
  });
});

describe("checkExpressionPath", () => {
  const primitive = { structureType: "primitive" };
  const topics = new Map([
    ["/a", { name: "/a", schemaName: "msg" }],
    ["/b", { name: "/b", schemaName: "msg" }],
    ["/d", { name: "/d", schemaName: "later" }],
    ["/n", { name: "/n", schemaName: undefined }],
  ]);
  const structures = messagePathStructures(
    new Map([
      [
        "msg",
        {
          definitions: [
            { name: "x", type: "float64" },
            { name: "s", type: "string" },
            { name: "flag", type: "bool" },
            { name: "list", type: "float64", isArray: true },
            { name: "inner", type: "inner" },
          ],
        },
      ],
      ["inner", { definitions: [{ name: "y", type: "float64" }] }],
    ]),
  );
  const problem = (path: string) => {
    const check = checkExpressionPath(parseMessagePath(path)!, topics, structures);
    return check && "problem" in check ? check.problem.message : undefined;
  };
  it.each([
    // `.@max` takes all values, `.max()` each of them
    ["(/a.list[:] * 2).@maxx", ".@max()"],
    ["(/a.list[:] * 2).rond()", ".round()"],
    ["(/a.list * 2).@maxx", ".max()"],
  ])("corrects %s without changing its meaning", (path, fix) => {
    const check = checkExpressionPath(parseMessagePath(path)!, topics, structures);
    expect(check && "problem" in check ? check.problem.fix : undefined).toBe(fix);
  });
  it.each([
    ["[1, 2][:]", primitive],
    ["(/a.list).diff()", { structureType: "array" }],
    ["/a.list * 2", primitive],
  ])("knows what each value of %s is", (path, structure) => {
    expect(checkExpressionPath(parseMessagePath(path)!, topics, structures)).toMatchObject({
      structure,
    });
  });
  const unchecked = (path: string) => {
    const check = checkExpressionPath(parseMessagePath(path)!, topics, structures);
    return check && "structure" in check ? check.unchecked?.message : undefined;
  };

  it.each([
    ["/a.x - /b.x", undefined],
    ["/a.list * 2", undefined],
    ["/a.list[:] - /a.x", undefined],
    ["/a.x", undefined], // no expression
    ['/a.s == "go"', undefined],
    ["/a.s == /a.s", undefined],
    ["/a.x != /b.flag", "/b.flag: fields of other topics must be numbers"],
    ["/a.s == /b.s", "/b.s: fields of other topics must be numbers"],
    ["/a.x - /c.x", undefined], // can't be checked, see below
    ["/c.x - /a.z", "No such field: /a.z"],
    ["(/c.x + 1).@ab", ".@ab is unknown or does not fit an array"],
    ["(/c.x + 1).@abs", undefined],
    ["(/c.x + 1).@max", undefined], // fits if `x` is an array
    // Only the first topic can give an array
    ["(/a.x + /c.x).@max", ".@max is unknown or does not fit a number"],
    ["(/a.x + /d.x).@max", ".@max is unknown or does not fit a number"],
    ["/c.x.@ab + 1", ".@ab is unknown"],
    ["/c.x.@max + 1", undefined],
    ["/n.x.@ab + 1", ".@ab is unknown"],
    ["/n.x.@max + 1", undefined],
    ["(/n.x + 1).@max", undefined],
    // Unknown, but certainly a single value
    ["(/c.x.@sum + 1).@max", ".@max is unknown or does not fit a number"],
    ["(/c.x.@abs.@sum + 1).@max", ".@max is unknown or does not fit a number"],
    ["(/c.q.@rpy.roll + 1).@max", ".@max is unknown or does not fit a number"],
    ["(/c.x[0] + 1).@max", ".@max is unknown or does not fit a number"],
    ["(/c.x[0]{>0} + 1).@max", ".@max is unknown or does not fit a number"],
    ["(/c.x[:]{>0} + 1).@max", undefined],
    ["(/c.x[0]{y==1}.list + 1).@max", undefined],
    ["(/c.x.@abs + 1).@max", undefined],
    ["(/c.x[0].list + 1).@max", undefined],
    ["(/c.x[:].@sum + 1).@max", undefined], // one sum per element
    ["/c.x{y}.z + 1", undefined],
    ["/c.x{y - 1}.z + 1", "The filter {y - 1} is not finished"],
    ["/n.x{}.z + 1", "The filter {} is not finished"],
    ["/c.x{y and not z}.z + 1", undefined],
    ["/a.x - /b.z", "No such field: /b.z"],
    ["/a.inner * 2", "/a.inner is not a number, string or boolean; pick a field"],
    ["/a.x - /b.list", "/b.list: pick one element of another topic's array, like /b.list[0]"],
    ["/a.x - /b.list[0]", undefined],
    ["norm(/a.inner)", ".norm() is unknown or does not fit a message"],
    ["abs(/a.s)", ".abs() is unknown or does not fit text"],
    ["upper(/a.s)", undefined],
    ["length(/a.list)", undefined],
    ["length([/a.inner])", undefined],
    ["[/a.inner].length()", undefined],
    ["sum(/a.list[:])", undefined],
    ["/a.list[:].max() - /a.x", undefined],
    ["/a.list[:] - /a.list[:].min()", undefined],
    [
      "diff(/a.list[:])",
      ".diff() is unknown or does not fit a number. For all values at once, write array(…).diff()",
    ],
    ["sum(array(/a.list[:]))", undefined],
    ["hypot(/a.x, /a.list[:])", undefined],
    ["hypot(/a.x)", "hypot() is unknown or does not fit what it is given"],
    ["max(/a.x, /b.x)", undefined],
    ["foo(/a.x)", ".foo() is unknown or does not fit a number"],
    ["(/a.x - /a.x).@abs", undefined],
    ["(/a.list[:] * 2).@max", undefined],
    ["(/a.x - /a.x).@ab", ".@ab is unknown or does not fit a number"],
    ["(/a.x - /a.x).@length", ".@length is unknown or does not fit a number"],
    ["(/a.x - /a.x).@ab + 1", ".@ab is unknown or does not fit a number"],
    // A modifier inside takes what its own operands give
    ["(/a.x + 1).@max + 1", ".@max is unknown or does not fit a number"],
    ["(/a.list + 1).@max + 1", undefined],
    ["((/a.list + 1).@sum + 1).@max", ".@max is unknown or does not fit a number"],
    ["((/a.list + 1).@abs + 1).@max", undefined],
    ["((/a.list + 1).@sum + /a.list).@max", undefined],
    ["((/c.x + 1).@sum + 1).@max", ".@max is unknown or does not fit a number"],
    ["((/c.x + 1).@abs + 1).@max", undefined],
    ["((/c.x + 1).@sum + /c.y).@max", undefined],
  ])("checks %s", (path, expected) => {
    expect(problem(path)).toBe(expected);
  });
  it.each([
    ["/a.x - /b.x", undefined],
    ["/a.x - /c.x", "Topic /c is not in the current data"],
    ["/a.x - /d.x", "The schema later is not loaded, so the fields can't be checked"],
  ])("says what is missing to check %s", (path, expected) => {
    expect(unchecked(path)).toBe(expected);
  });
});
