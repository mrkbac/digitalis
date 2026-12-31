// SPDX-License-Identifier: MPL-2.0

import {
  MessagePathFilter,
  packPointFields,
  parseMessagePath,
  pointIndexes,
  pointLayout,
} from "@digitalis/message-path";
import { parsePointFilter } from "@digitalis/suite-base/components/MessagePathSyntax/parsePointFilter";

import {
  createPointFilter,
  isRelativeTo,
  pointFilterMask,
  scanFilterMask,
  shaderFieldsOf,
} from "./pointFilter";

const NO_FRAMES = new Map();
const POINTS = [
  [0, 0, 0, 5],
  [3, 4, 1, 20],
  [-1, 0, 2, 30],
  [8, 1, 3, 40],
];

function filterOf(text: string, names: readonly string[], type: "float32" | "float64" = "float32") {
  const { filters = [] } = parsePointFilter(text) as Partial<
    Extract<ReturnType<typeof parsePointFilter>, { filters: unknown }>
  >;
  return createPointFilter(
    text,
    filters,
    new Map(),
    new Map(names.map((name) => [name, { offset: 0, type }])),
  )!;
}

describe("createPointFilter", () => {
  it.each([
    ["{@norm<20}{z<2}", []],
    ["{@max(x, y)>1}", []],
    ["{intensity>10}{x>0}", ["intensity"]],
    ["{@sum(x, intensity)>10}", ["x", "intensity"]],
    ["{@norm>1 and intensity>10}", ["x", "y", "z", "intensity"]],
  ])("copies only the fields that %s reads", (text, fields) => {
    expect(filterOf(text, ["x", "y", "z", "intensity"]).fields).toEqual(fields);
  });
});

describe("shaderFieldsOf", () => {
  it("leaves out coordinates that the decoded positions round", () => {
    const types = {
      x: "int32",
      y: "float64",
      z: "int16",
      intensity: "int32",
      ring: "uint32",
    } as const;
    const columns = new Map(
      Object.entries(types).map(([name, type]) => [name, { offset: 0, type }]),
    );
    expect([...shaderFieldsOf(columns)]).toEqual([
      ["x", undefined],
      ["y", undefined],
      ["z", "f32"],
      ["intensity", "i32"],
      ["ring", "u32"],
    ]);
  });
});

describe("scanFilterMask", () => {
  it("compares coordinates as the message has them, not rounded to float32", () => {
    const layout = pointLayout({
      point_stride: 16,
      fields: ["x", "y"].map((name, i) => ({ name, offset: i * 8, type: 8 })),
      data: new Uint8Array(new Float64Array([0.1, 0, 0.2, 0]).buffer),
    })!;
    const filter = filterOf("{x==0.1}", ["x", "y"], "float64");
    const positions = new Float32Array([0.1, 0, 0, 0.2, 0, 0]);
    const mask = scanFilterMask(
      filter,
      positions,
      packPointFields(layout, filter.fields),
      NO_FRAMES,
    )!;
    expect([...pointIndexes(mask)]).toEqual([0]);
    // A distance is computed anyway, so it doesn't need a copy
    expect(filterOf("{@norm<1}", ["x", "y", "z"], "float64").fields).toEqual([]);
  });

  it.each(["{@norm>4}", "{@max(x, z)>1}", "{@max(x, y)>1}", "{@min(x, y, z)>=0}", "{not y}"])(
    "matches the points of the message with %s, also without z",
    (text) => {
      for (const names of [
        ["x", "y"],
        ["x", "y", "z"],
        ["x", "y", "intensity"],
      ]) {
        const index = { x: 0, y: 1, z: 2, intensity: 3 } as Record<string, number>;
        const data = new Float32Array(
          POINTS.flatMap((point) => names.map((name) => point[index[name]!]!)),
        );
        const layout = pointLayout({
          point_stride: names.length * 4,
          fields: names.map((name, i) => ({ name, offset: i * 4, type: 7 })),
          data: new Uint8Array(data.buffer),
        })!;
        const positions = new Float32Array(
          POINTS.flatMap(([x, y, z]) => [x!, y!, names.includes("z") ? z! : 0]),
        );
        const filter = filterOf(text, names);
        const mask = scanFilterMask(
          filter,
          positions,
          packPointFields(layout, filter.fields),
          NO_FRAMES,
        );
        expect([names, ...pointIndexes(mask!)]).toEqual([
          names,
          ...pointIndexes(pointFilterMask(filter, layout, NO_FRAMES)!),
        ]);
      }
    },
  );
});

describe("isRelativeTo", () => {
  it.each([
    ["t - t.@min", true],
    ["(t - (t).@min) * 1000", true],
    ["(points[:].t).@max - t", true],
    ["t - 1", false],
    ["t + z.@min", false],
    ["t - z.@min", false],
    ["t + t.@min", false],
  ])("tells whether %s is a difference in time", (text, expected) => {
    const [filter] = parseMessagePath(`/c.points[:]{(${text}) - 0<0}`)!.messagePath.slice(2);
    const { expression } = filter as MessagePathFilter;
    expect(isRelativeTo(expression!, "t")).toBe(expected);
  });
});
