// SPDX-License-Identifier: MPL-2.0

import { filterMatches } from "@digitalis/message-path";

import {
  followComputedPointField,
  parseComputedPointFields,
  parseComputedPointFilter,
} from "./computedPointFields";

const FIELDS = ["x", "y", "z", "intensity"];

const matches = (filter: string, definitions: string, point: Record<string, number>) => {
  const { computed, problem } = parseComputedPointFields(definitions, FIELDS);
  expect(problem).toBeUndefined();
  const parsed = parseComputedPointFilter(filter, FIELDS, computed);
  if (parsed.problem) {
    throw new Error(parsed.problem.message);
  }
  return parsed.filters.every((each) => filterMatches(each, point));
};

describe("parseComputedPointFields", () => {
  it("lets filters compare the fields", () => {
    const point = { x: 3, y: 4, z: 0, intensity: 7 };
    const definitions = "distance = @norm; double=intensity.@mul(2) ;";
    expect(matches("{distance<5.5}", definitions, point)).toBe(true);
    expect(matches("{distance<4.5}", definitions, point)).toBe(false);
    expect(matches("{double==14 and not distance<5}", definitions, point)).toBe(true);
    expect(matches("{distance.@mul(2)==10}{x==3}", definitions, point)).toBe(true);
  });

  it("lets a field use the ones before it", () => {
    const point = { x: 3, y: 4, z: 0, intensity: 7 };
    expect(matches("{rest==2}", "distance = @norm; rest = distance.@sub(3)", point)).toBe(true);
  });

  it("lets a field be another name", () => {
    expect(matches("{height>1}", "height = z", { x: 0, y: 0, z: 2, intensity: 0 })).toBe(true);
  });

  it("names a field without a name after what it is", () => {
    const text = "@norm; far = @norm; far.@mul(2); a = z.@abs";
    const { computed, problem } = parseComputedPointFields(text, FIELDS);
    expect(problem).toBeUndefined();
    expect(computed.map(({ name, hasOwnName }) => [name, hasOwnName])).toEqual([
      ["@norm", false],
      ["far", true],
      ["far.@mul(2)", false],
      ["a", true],
    ]);
    const point = { x: 3, y: 4, z: 0, intensity: 7 };
    expect(matches("{@norm<5.5}{far.@mul(2)==10}", text, point)).toBe(true);
  });

  it.each([
    ["distance", "No such field: distance"],
    ["distance = ", "Write what distance is, like distance = @norm"],
    ["z", "There is already a field z"],
    ["@norm; @norm", "There is already a field @norm"],
    ["x==2", undefined],
    ["z = @norm", "There is already a field z"],
    ["a = x; a = y", "There is already a field a"],
    ["a = nope.@abs", "a: No such field: nope"],
    ["a = x<2", undefined],
    ["a = x==2 or y", undefined],
    ["a = x==0}{y", undefined],
    ["a = b; b = x", "a: No such field: b"],
    ["a = x.@abs; b = @max(a, y)", "b: a is computed, so functions can't take it as an argument"],
  ])("explains what is wrong in %s", (text, message) => {
    const { problem } = parseComputedPointFields(text, FIELDS);
    expect(problem).toBeDefined();
    expect(message ?? problem?.message).toBe(problem?.message);
  });

  it("keeps the fields without a problem", () => {
    const { computed } = parseComputedPointFields("a = x; b = nope; c = a.@abs", FIELDS);
    expect(computed.map(({ name }) => name)).toEqual(["a", "c"]);
  });
});

describe("followComputedPointField", () => {
  it.each([
    ["z.@mul(2)", "x; z.@mul(2)", "x; z.@mul(", "z.@mul("],
    ["z.@mul(", "x; z.@mul(", "x; z.@mul(3)", "z.@mul(3)"],
    ["@norm", "@norm", "distance = @norm", "distance"],
    ["far", "far = x; a = y", "farther = x; a = y", "farther"],
    ["far", "far = x", "far = y", "far"],
    ["far", "far = x; a = y", "a = y", "far"], // removed
    ["x", "far = x", "farther = x", "x"], // a field of the cloud
  ])("%s, from %s to %s", (name, before, after, expected) => {
    expect(followComputedPointField(name, before, after)).toBe(expected);
  });
});
