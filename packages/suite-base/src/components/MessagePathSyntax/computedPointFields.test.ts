// SPDX-License-Identifier: MPL-2.0

import {
  filterMatches,
  pointFiltersMask,
  pointIndexes,
  pointLayout,
  pointNumbers,
  type MessagePathFilter,
} from "@digitalis/message-path";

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
    ["distance = ", "Write what distance is, like distance = .norm()"],
    ["z", "There is already a field z"],
    ["@norm; @norm", "There is already a field @norm"],
    ["z = @norm", "There is already a field z"],
    ["a = x; a = y", "There is already a field a"],
    ["a = nope.@abs", "a: No such field: nope"],
    ["a = x -", "a: The end is missing"],
    ["a = x-1", "a: Put spaces around operators, like /a.x - /a.y"],
    [
      "a = /other.points[:].x",
      "a: /other: only the points of this cloud can be read here, like x or points[:].x.@min",
    ],
    [
      "a = points[0:9].x - 1",
      "a: Put a function around some of the points, like mean(array(points[0:9].x))",
    ],
    [
      "a = x - 1; b = (points[0:9].a).@min",
      "b: a is computed, so it can't be read from only some of the points",
    ],
    ["a = x==0}{y", undefined],
    ["a = b; b = x", "a: No such field: b"],
    ["a = x.@abs; b = @max(a, y)", "b: a is computed, so functions can't take it as an argument"],
  ])("explains what is wrong in %s", (text, message) => {
    const { problem } = parseComputedPointFields(text, FIELDS);
    expect(problem).toBeDefined();
    expect(message ?? problem?.message).toBe(problem?.message);
  });

  it("marks what is wrong, in the whole text", () => {
    const marked = (text: string) => {
      const { loc } = parseComputedPointFields(text, FIELDS).problem!;
      return loc && text.slice(loc.start, loc.end);
    };
    expect(marked("far = @norm; b = far - nope * 2")).toBe("nope");
    expect(marked("b = (x - 1).@nope")).toBe(".@nope");
    expect(marked("b = x -")).toBe("-");
    expect(marked("a = x - 1; b = (points[0:9].a).@min")).toBe("a");
    expect(marked("a = x.@abs; b = @max(a, y)")).toBe("@max(a, y)");
    expect(marked("@norm; @norm")).toBe("@norm");
  });

  it("keeps the fields without a problem", () => {
    const { computed } = parseComputedPointFields("a = x; b = nope; c = a.@abs", FIELDS);
    expect(computed.map(({ name }) => name)).toEqual(["a", "c"]);
  });
});

describe("computed fields with operators", () => {
  // Nanoseconds as lidars write them: a 32-bit float would round them to 137 s
  const START = 1_767_225_600_000_000_000;
  const points = [0, 512, 1024, 51_200].map((after, i) => ({ x: i, y: 2 * i, t: START + after }));
  const fields = ["x", "y", "t"];
  const topic = "/lidar/points";
  const layout = pointLayout({
    fields: fields.map((name, i) => ({ name, offset: i * 8, datatype: 8, count: 1 })),
    data: new Uint8Array(new Float64Array(points.flatMap(({ x, y, t }) => [x, y, t])).buffer),
    point_step: 24,
  })!;
  const numbers = (text: string) => {
    const { computed, problem } = parseComputedPointFields(text, fields, topic);
    expect(problem).toBeUndefined();
    return Array.from(pointNumbers(layout, computed.at(-1)!.number));
  };
  const shown = (filter: string, definitions = "") => {
    const { computed } = parseComputedPointFields(definitions, fields, topic);
    const parsed = parseComputedPointFilter(filter, fields, computed, topic);
    expect(parsed.problem).toBeUndefined();
    const { filters } = parsed as { filters: MessagePathFilter[] };
    return [...pointIndexes(pointFiltersMask(layout, filters)!)];
  };

  it.each([
    "t - (t).@min",
    "t - t.@min",
    "/lidar/points.points[:].t - /lidar/points.points[:].t.@min",
    "first = t.@min; t - first",
    "t - (points[:].t).@min",
    "t - ((/lidar/points.points[:].t).@min)",
    "/lidar/points.points[:].t - ((/lidar/points.points[:].t).@min)",
    "first = (t).@min; t - first",
    "after = t - points[0].t",
    "(t - (points[:].t).@min).@abs",
    "t - (points[0:1].t).@min",
    "t - (points[:]{x==0}.t).@max",
  ])("gives the time since the first point as %s", (text) => {
    expect(numbers(text)).toEqual([0, 512, 1024, 51_200]);
  });

  it.each([
    ["x - 1", [-1, 0, 1, 2]],
    ["-x ** 2 + 1", [1, 0, -3, -8]],
    ["y / 2 * 3", [0, 3, 6, 9]],
    ["(x - 5) % 3 + 0", [1, 2, 0, 1]],
    ["double = x * 2; double.@add(1) - y", [1, 1, 1, 1]],
    ["double = x * 2; (double).@max - double", [6, 4, 2, 0]],
    ["x > 1", [0, 0, 1, 1]],
    ["x>1 and y != 6", [0, 0, 1, 0]],
    ["not x == y", [0, 1, 1, 1]],
    ["(x - (x).@mean).@abs", [1.5, 0.5, 0.5, 1.5]],
    ["(points[:].x).@length", [4, 4, 4, 4]],
    ["a = y; points[:]{a>1}.x.@min + 0", [1, 1, 1, 1]],
    ["a = y - 1; points[:]{a>1}.x.@min + 0", [2, 2, 2, 2]],
  ])("computes %s", (text, expected) => {
    expect(numbers(text)).toEqual(expected);
  });

  it.each([
    ["{t - (t).@min<1000}", "", [0, 1]],
    ["{x - 1 < 1}", "", [0, 1]],
    ["{x - 1<1 and not y==0}", "", [1]],
    ["{y>x}", "", [1, 2, 3]],
    ["{points[:]{y>x}.x.@min<x}", "", [2, 3]],
    ["{3 <= x + y}{x<3}", "", [1, 2]],
    ["{after<1000 or x==3}", "after = t - (t).@min", [0, 1, 3]],
    ["{after.@div(1000)>1}", "after = t - (t).@min", [2, 3]],
    ["{(after).@max == after}", "after = t - (t).@min", [3]],
    ["{after.@max == after}", "after = t - t.@min", [3]],
    ["{far.@max>5}", "far = y", [0, 1, 2, 3]],
    ["{far>y - 1}", "far = x", [0]],
  ])("filters by %s", (filter, definitions, expected) => {
    expect(shown(filter, definitions)).toEqual(expected);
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
