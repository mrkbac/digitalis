// SPDX-License-Identifier: MPL-2.0

// What our paths have in addition to FoxQL, see foxql.test.ts

import { messagePathValues } from "./expression";
import { parseMessagePath } from "./parseMessagePath";

const MESSAGE = {
  objects: [
    { name: "car", score: 1, on: true, error: 1, sizes: [1, 2], p: { x: 3, y: 4 } },
    { name: "bus", score: 3, on: false, error: 0, sizes: [3], p: { x: 0, y: 1 } },
    { name: "van", score: 3, sizes: [], p: { x: 6, y: 8 } },
  ],
  numbers: [1, 5, -5],
  floats: new Float64Array([2, 4]),
  ids: [9007199254740993n, 9007199254740995n],
  none: [],
  odd: [{ p: { x: null, y: 1 } }, { p: { x: 3, y: 4 } }, { p: { x: 6, y: 8 } }],
  mixed: [1, "abc", [1, 2], null],
  q: [0, 0, 0, 1],
};

function valuesOf(path: string): unknown[] {
  const parsed = parseMessagePath(path);
  if (!parsed) {
    throw new Error(`does not parse: ${path}`);
  }
  return messagePathValues(parsed, MESSAGE);
}

describe("functions of a whole slice", () => {
  it.each([
    // No value of these has a length of its own
    ["/t.objects[:].length()", [3]],
    ["/t.objects[:]{score>1}.length()", [2]],
    ["/t.objects[:]{score>9}.length()", [0]],
    ["/t.objects[:]{score>1}.score.length()", [2]],
    ["/t.objects[1:2].length()", [2]],
    ["/t.numbers[:]{.abs()>2}.length()", [2]],
    // Could be empty texts as well, which the schema tells, see resolveEnumNames.test.ts
    ["/t.none[:].length()", []],
    ["/t.none[:].string().length()", []],
    // A value without a result at the start does not change what the function takes
    ["/t.odd[:].p.norm()", [5, 10]],
    ["/t.odd[:].p.norm() * 2", [10, 20]],
    ["norm(/t.odd[:].p)", [5, 10]],
    ["/t.mixed[:].length()", [3, 2]],
    ["/t.mixed[:].max()", [2]],
    // Older spellings after a call take each value, as after the slice
    ["/t.objects[:].name.length().@string", ["3", "3", "3"]],
    ["/t.objects[:].p.norm().@float", [5, 1, 10]],
    // and after a group the whole slice
    ["(/t.objects[:].name).length().@max", [3]],
    ["(/t.objects[:].p).norm().@sum * 2", [32]],
    ["norm(/t.objects[:].p).@max", [10]],
    // One after the other
    ["/t.objects[:].p.norm().max()", [10]],
    ["/t.objects[:].name.length().max()", [3]],
    ["/t.objects[:].name.lower().length().max()", [3]],
    ["/t.objects[:].sizes.max().max()", [3]],
    ["/t.objects[:]{score>1}.sizes.length().sum().mul(2)", [2]],
    ["(/t.objects[:].p).norm().max()", [10]],
    ["/t.objects[:]{score>9}.name.length().length()", [0]],
    ["/t.objects[:]{sizes[:].abs().max().length()==1}.name", []],
    ["/t.nope[:].length()", []],
    ["/t.objects[:].nope.length()", []],
    // Only the present ones count
    ["/t.objects[:].error.length()", [2]],
    ["/t.objects[:].score.max()", [3]],
    ["/t.objects[:].error.mean()", [0.5]],
    ["/t.numbers[:].abs().max()", [5]],
    ["/t.numbers[:].max().mul(2)", [10]],
    ["/t.floats[:].sum()", [6]],
    ["/t.numbers[0:1].norm()", [Math.sqrt(26)]],
    ["/t.numbers[:].contains(5)", [true]],
    // In math, and as an argument
    ["/t.objects[:].score.max() * 2", [6]],
    ["/t.objects[:].score - /t.objects[:].score.min()", [0, 2, 2]],
    ["/t.objects[:].score.max() == 3", [true]],
    ["(/t.objects[:].score * 2).max()", [6]],
    ["max(/t.objects[:].score)", [3]],
    ["(/t.objects[:]{score>1}).length()", [2]],
    ["hypot(/t.numbers[:].max(), 12)", [13]],
    ["/t.objects[:]{sizes[:].length()==1}.name", ["bus"]],
    // Each value has one of its own, as in FoxQL
    ["/t.objects[:].name.length()", [3, 3, 3]],
    ["/t.objects[:]{score>9}.name.length()", []],
    ["/t.objects[:].sizes.length()", [2, 1, 0]],
    ["/t.objects[:].sizes.max()", [2, 3]],
    ["/t.objects[:].p.norm()", [5, 1, 10]],
    ["/t.objects[:].score.max(2)", [2, 3, 3]],
    ['/t.objects[:].name.contains("a")', [true, false, true]],
  ])("%s", (path, expected) => {
    expect(valuesOf(path)).toEqual(expected);
  });
});

describe("the whole list in a filter", () => {
  it.each([
    ["{score==score.max()}", ["bus", "van"]],
    ["{score==max(score)}", ["bus", "van"]],
    ["{score - score.@max>=0}", ["bus", "van"]],
    ["{score<score.mean()}", ["car"]],
    ["{error==error.max()}", ["car"]],
    ["{p.y>=(p.x + p.y).max() - 6}", ["van"]],
    ["{score==score.max() and not error==0}", []],
    ["{score.max()==3}", ["car", "bus", "van"]],
    ["{nope.max()==null and on}", ["car"]],
    ["{score.max()}", ["car", "bus", "van"]],
    ["{(score.max())}", ["car", "bus", "van"]],
    ["{(score).max()}", ["car", "bus", "van"]],
    ["{error.min()}", []],
    ["{not error.min()}", ["car", "bus", "van"]],
    // Missing everywhere
    ["{nope.sum()==0}", []],
    ["{not nope.sum()==1}", []],
    ["{nope.sum()==null}", ["car", "bus", "van"]],
    // Each object has sizes of its own
    ["{sizes.max()==3}", ["bus"]],
    ["{sizes.max() - 1==1}", ["car"]],
    // Of all, not only of what the filter before leaves
    ["{score<2}{score==score.max()}", []],
  ])("%s", (filter, expected) => {
    expect(valuesOf(`/t.objects[:]${filter}.name`)).toEqual(expected);
  });

  it("is that of all elements also for some or one of them", () => {
    expect(valuesOf("/t.objects[0]{score<score.max()}.name")).toEqual(["car"]);
    expect(valuesOf("/t.objects[0:1]{score==score.min()}.name")).toEqual(["car"]);
    expect(valuesOf("(/t.objects[:]){score==score.max()}.name")).toEqual(["bus", "van"]);
    expect(valuesOf("(/t.objects[:]){score<2}{score==score.max()}.name")).toEqual([]);
    expect(valuesOf("/t.objects[:]{score==score.max()}.score * 2")).toEqual([6, 6]);
  });

  it("keeps 64-bit integers exact", () => {
    expect(valuesOf("/t.ids[:]{.max() - 9007199254740993 == 2}")).toEqual(MESSAGE.ids);
  });
});

describe("fields alone and missing ones in filters", () => {
  it.each([
    ["{on}", ["car"]],
    ["{(on)}", ["car"]],
    ["{error}", ["car"]],
    ["{nope}", []],
    ["{sizes.max()}", ["car", "bus"]],
    ['{name.contains("a")}', ["car", "van"]],
    ['{contains(name, "a")}', ["car", "van"]],
    ['{not name.contains("a")}', ["bus"]],
    ["{not on}", ["bus"]],
    ["{not error==1}", ["bus"]],
    ["{not error + 0==1}", ["bus"]],
    ["{not not error==1}", ["car"]],
    ["{not error==null}", ["car", "bus"]],
    ["{error==null or not error==1}", ["bus", "van"]],
    // One side decides without the other
    ["{not (error==1 and score==1)}", ["bus", "van"]],
    ["{not (error==1 or score==1)}", ["bus"]],
    ['{not score=="1"}', []],
  ])("%s", (filter, expected) => {
    expect(valuesOf(`/t.objects[:]${filter}.name`)).toEqual(expected);
  });
});
