// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { parseMessagePath, type PointWordType } from "@digitalis/message-path";

import { calculatedRange, filterShader, wordRange, type ShaderFields } from "./filterShader";

const TYPES: ShaderFields = new Map<string, PointWordType | undefined>([
  ["x", "f32"],
  ["y", "f32"],
  ["z", "f32"],
  ["intensity", "f32"],
  ["t", "u32"],
  ["stamp", undefined], // a double
]);

const filtersOf = (text: string) =>
  parseMessagePath(`/c.points[:]${text}`)!.messagePath.filter((part) => part.type === "filter");
const shaderOf = (text: string, types = TYPES) => filterShader(filtersOf(text), types);

/** What the shader does with a word: whether its place in the order is in the range */
function contains({ lo, hi }: { lo: number; hi: number }, type: PointWordType, value: number) {
  const word = new DataView(new ArrayBuffer(4));
  if (type === "f32") {
    word.setFloat32(0, value);
  } else {
    word.setInt32(0, value);
  }
  const bits = word.getUint32(0);
  const order =
    type === "u32"
      ? bits
      : type === "i32"
        ? (bits ^ 0x80000000) >>> 0
        : (bits >>> 31 === 1 ? ~bits : bits | 0x80000000) >>> 0;
  return order >= lo && order <= hi;
}

const FLOATS = [
  -Infinity,
  -3.4028234663852886e38,
  -2,
  Math.fround(-0.1),
  -1.401298464324817e-45,
  -0,
  0,
  1.401298464324817e-45,
  Math.fround(0.1),
  2,
  2.000000238418579,
  3.4028234663852886e38,
  Infinity,
];
const BOUNDS = [...FLOATS, 0.1, -0.1, 1e-300, -1e-300, 1e300, -1e300, 2.0000001];

describe("wordRange", () => {
  it("has exactly the floats between any two doubles", () => {
    for (const lo of BOUNDS) {
      for (const hi of BOUNDS) {
        const range = wordRange("f32", lo, hi);
        const inside = FLOATS.filter((x) => contains(range, "f32", x));
        expect([lo, hi, inside]).toEqual([lo, hi, FLOATS.filter((x) => x >= lo && x <= hi)]);
        expect(contains(range, "f32", NaN)).toBe(false);
      }
    }
  });

  it.each([
    ["i32", [-(2 ** 31), -6, -5, 0, 7, 2 ** 31 - 1]],
    ["u32", [0, 1, 7, 2 ** 31, 2 ** 32 - 1]],
  ] as const)("has exactly the %s between any two numbers", (type, numbers) => {
    const bounds = [...numbers, -Infinity, Infinity, -5.5, 6.5, 2 ** 40, -(2 ** 40)];
    for (const lo of bounds) {
      for (const hi of bounds) {
        const range = wordRange(type, lo, hi);
        const inside = numbers.filter((x) => contains(range, type, x));
        expect([lo, hi, inside]).toEqual([lo, hi, numbers.filter((x) => x >= lo && x <= hi)]);
      }
    }
  });

  it("is empty for a bound that is no number", () => {
    expect(contains(wordRange("f32", NaN, Infinity), "f32", 1)).toBe(false);
  });
});

describe("calculatedRange", () => {
  const off = (x: number) => Math.fround(x * (1 + 3e-7)); // some floats further
  it.each([
    ["==", [false, true, true, false]],
    ["<=", [true, true, true, false]],
    ["<", [true, false, false, false]],
    [">=", [false, true, true, true]],
    [">", [false, false, false, true]],
  ])("counts a value that is slightly off as equal with %s", (operator, expected) => {
    const range = calculatedRange(filtersOf(`{x.@abs${operator}2.1}`)[0]!);
    const values = [2, Math.fround(2.1), off(2.1), 2.2];
    expect(values.map((x) => contains(range, "f32", x))).toEqual(expected);
  });
});

describe("filterShader", () => {
  it("needs no new shader for other numbers and comparisons", () => {
    const key = shaderOf("{z<2}{@norm<20}")!.key;
    expect(shaderOf("{z<3}{@norm<21}")!.key).toBe(key);
    expect(shaderOf("{z>=2}{@norm!=20}")!.key).toBe(key);
    expect(shaderOf("{x<2}{@norm<20}")!.key).not.toBe(key);
    expect(shaderOf("{z<2 or @norm<20}")!.key).not.toBe(key);
    expect(shaderOf("{z.@abs<2}{@norm<20}")!.key).not.toBe(key);
    expect(shaderOf("{x.@add(1)<2}")!.key).toBe(shaderOf("{x.@add(2,3)<4}")!.key);
  });

  it("needs no new shader for a frame of another name", () => {
    const shader = shaderOf('{@in("map").z<3}{@in("odom").@norm(x, y)<9}{@in("map").z>1}')!;
    expect(shader.frames).toEqual(["map", "odom"]);
    expect(shader.fields).toEqual(["x", "y", "z"]);
    expect(_.uniqWith(shader.frameAxes, _.isEqual)).toEqual([
      { frame: 0, axis: 2 },
      { frame: 1, axis: 0 },
      { frame: 1, axis: 1 },
    ]);
    const keyOf = (text: string) => shaderOf(text)!.key;
    expect(keyOf('{@in("map").z<3}')).toBe(keyOf('{@in("odom").z<4}'));
    expect(keyOf('{@in("map").z<3}')).not.toBe(keyOf('{@in("map").x<3}'));
    expect(keyOf('{@in("map").z<3}')).not.toBe(keyOf("{z<3}"));
  });

  it("reads expressions, whose numbers are not part of the shader", () => {
    const shader = shaderOf("{x - 1<y * 2 and not intensity>3}")!;
    expect(shader.fields).toEqual(["x", "y", "intensity"]);
    expect(shaderOf("{x - 5<y * 3 and not intensity>4}")!.key).toBe(shader.key);
    expect(shaderOf("{x + 5<y * 3 and not intensity>4}")!.key).not.toBe(shader.key);
    expect(shaderOf("{x - y<2}{intensity>3}")!.fields).toEqual(["x", "y", "intensity"]);
    // One of a field and a number is as exact as without the rest
    expect(shaderOf("{(t)<5 and x>1}")!.key).toBe(shaderOf("{t<5 and x>1}")!.key);
    expect(shaderOf('{@in("map").z - z>1}')!.frames).toEqual(["map"]);
  });

  it.each([
    "{x - (x).@min<5}", // needs all points
    "{x - points[0].x<5}",
    "{stamp - 1<5}",
    "{t + x<5}",
    "{x % 2==0}",
    "{x / y<2}", // y can be 0
    "{(x - y).@floor==1}",
    "{x + 100000000 - 100000000>0.5}", // the first sum loses x
  ])("leaves %s to the CPU", (text) => {
    expect(shaderOf(text)).toBeUndefined();
  });

  it("adds a large number to a field, which loses no more than the CPU's bound", () => {
    expect(shaderOf("{x - 500000<5}")).toBeDefined();
  });

  it("reads only the fields it needs", () => {
    expect(shaderOf("{intensity>10}{z<2}")!.fields).toEqual(["intensity", "z"]);
    expect(shaderOf("{@norm<20}")!.fields).toEqual(["x", "y", "z"]);
    expect(
      shaderOf("{@norm<20}", new Map([...TYPES].filter(([name]) => name !== "z")))!.fields,
    ).toEqual(["x", "y"]);
  });

  it.each([
    "{stamp>5}", // doubles
    "{@max(x,stamp)>5}",
    "{t.@div(1000)<5}", // a float is not enough for the integer
    "{x.@sin>0.5}", // only right to a few digits
    "{x.@div(0)>1}",
    "{x==null}",
    "{z<2 and stamp>5}",
    "{z<2}{x.@cos>0}",
    // A float rounds to the next step: 41 / 41 to 0.99999994, 0.7 * 10 to 7, 0.35 * 10 to 3.5
    "{intensity.@div(41).@floor==1}",
    "{x.@mul(10).@floor==6}",
    "{x.@round(1)==0.3}",
    "{x.@min(0.1).@ceil==1}",
    "{x.@sub(0.1).@sign==1}",
    "{@norm.@floor==5}",
    "{@max(x,0.1).@floor==0}",
    '{@in("map").z.@floor==0}',
    '{not @in("map").z}',
  ])("leaves %s to the CPU", (text) => {
    expect(shaderOf(text)).toBeUndefined();
  });

  it.each([
    "{intensity.@floor.@mul(0.1)==0.4}",
    "{intensity.@div(16).@floor==1}",
    "{x.@round==2}",
    "{x.@abs.@min(3).@ceil==2}",
    "{@max(x,y).@floor==5}",
    "{x.@mul(0.1).@add(2).@abs<5}",
    '{@in("map").z<3}',
    '{@in("map").@norm(x, y).@mul(2)>1 and intensity>5}',
  ])("runs %s on the GPU, whose steps get exact numbers", (text) => {
    expect(shaderOf(text)).toBeDefined();
  });
});
