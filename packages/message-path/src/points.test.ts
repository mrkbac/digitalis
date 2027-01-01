// SPDX-License-Identifier: MPL-2.0

import { filterMatches, topLevelFields, messagePathValues } from "./expression";
import { hasVariables, messagePathSyntaxError, parseMessagePath } from "./parseMessagePath";
import {
  addPointCloudDecoder,
  countPoints,
  filterFrames,
  packPointFields,
  pointAt,
  pointFilterMask,
  pointIndexes,
  pointLayout,
  pointNumbers,
  pointSelection,
  pointsOf,
  pointWordType,
  writePointWords,
} from "./points";
import type { MessagePathFilter } from "./types";

type Type =
  | "Int8"
  | "Uint8"
  | "Int16"
  | "Uint16"
  | "Int32"
  | "Uint32"
  | "Float32"
  | "Float64"
  | "Float16";
const ROS: Type[] = ["Int8", "Uint8", "Int16", "Uint16", "Int32", "Uint32", "Float32", "Float64"];
const FOXGLOVE: Type[] = [
  "Uint8",
  "Int8",
  "Uint16",
  "Int16",
  "Uint32",
  "Int32",
  "Float32",
  "Float64",
  "Float16",
];
const size = (type: Type) => Number(/\d+/.exec(type)![0]) / 8;

type Options = {
  schema?: "ros" | "foxglove";
  bigEndian?: boolean;
  /** Points per row, and bytes after each row */
  width?: number;
  padding?: number;
  /** Bytes before the data, so floats are not aligned */
  shift?: number;
};

/** A cloud with the given fields and points, packed without gaps */
function cloud(
  types: Record<string, Type>,
  points: Record<string, number>[],
  {
    schema = "ros",
    bigEndian = false,
    width = points.length,
    padding = 0,
    shift = 0,
  }: Options = {},
) {
  let step = 0;
  const fields = Object.entries(types).map(([name, type]) => {
    const offset = step;
    step += size(type);
    return schema === "ros"
      ? { name, offset, datatype: ROS.indexOf(type) + 1, count: 1 }
      : { name, offset, type: FOXGLOVE.indexOf(type) + 1 };
  });
  const height = width > 0 ? points.length / width : 0;
  const row_step = width * step + padding;
  const buffer = new ArrayBuffer(shift + height * row_step);
  const view = new DataView(buffer, shift);
  for (const [i, point] of points.entries()) {
    let at = Math.floor(i / width) * row_step + (i % width) * step;
    for (const [name, type] of Object.entries(types)) {
      view[`set${type}`](at, point[name]!, !bigEndian);
      at += size(type);
    }
  }
  const data = new Uint8Array(buffer, shift);
  return schema === "ros"
    ? {
        header: {},
        height,
        width,
        fields,
        is_bigendian: bigEndian,
        point_step: step,
        row_step,
        data,
      }
    : { frame_id: "", point_stride: step, fields, data };
}

const values = (path: string, message: unknown) =>
  messagePathValues(parseMessagePath(path)!, message);

const XYZ = { x: "Float32", y: "Float32", z: "Float32", intensity: "Uint8" } as const;
const FOUR = [
  { x: 0, y: 0, z: 1, intensity: 5 },
  { x: 3, y: 4, z: 0, intensity: 20 },
  { x: -1, y: 0, z: 2, intensity: 30 },
  { x: 1, y: 1, z: 3, intensity: 40 },
];

describe("points in paths", () => {
  it("reads points like a list of objects", () => {
    const message = cloud(XYZ, FOUR);
    expect(values("/lidar.points.@length", message)).toEqual([4]);
    expect(values("/lidar.points[1]", message)).toEqual([FOUR[1]]);
    expect(values("/lidar.points[-1].z", message)).toEqual([3]);
    expect(values("/lidar.points[1:2].intensity", message)).toEqual([20, 30]);
    expect(values("/lidar.points[:].x.@abs", message)).toEqual([0, 3, 1, 1]);
    expect(values("/lidar.points[:].@norm", message)[1]).toBe(5);
    // Like a list of objects without that field
    expect(values("/lidar.points[1:2].missing", message)).toEqual([undefined, undefined]);
  });

  it("filters points and reduces the ones left", () => {
    const message = cloud(XYZ, FOUR);
    expect(values("/lidar.points[:]{intensity>10}{z<2.5}.z", message)).toEqual([0, 2]);
    expect(values("/lidar.points[:]{intensity>10 and not z<1}", message)).toEqual([
      FOUR[2],
      FOUR[3],
    ]);
    expect(values("/lidar.points[1:2]{z>1}.z", message)).toEqual([2]);
    expect(values("(/lidar.points[:]{intensity>10}).@length", message)).toEqual([3]);
    expect(values("(/lidar.points[:]{intensity>10}.z).@min", message)).toEqual([0]);
    expect(values("(/lidar.points[:].z).@mean", message)).toEqual([1.5]);
    expect(values("(/lidar.points[:]{z>=2}).@length / /lidar.points.@length", message)).toEqual([
      0.5,
    ]);
    expect(values("/lidar.points[:].x + /lidar.points[:].y", message)).toEqual([0, 7, -1, 2]);
  });

  it("filters by functions, such as the distance from the sensor", () => {
    const message = cloud(XYZ, FOUR);
    expect(values("/lidar.points[:]{@norm<2}.intensity", message)).toEqual([5]);
    expect(values("/lidar.points[:]{x.@abs<=1 and y.@abs<1}.intensity", message)).toEqual([5, 30]);
    expect(values("/lidar.points[:]{x.@add(1).@abs>1}.intensity", message)).toEqual([20, 40]);
  });

  it("filters the message itself by its points", () => {
    const message = cloud(XYZ, FOUR);
    expect(values("/lidar{points.@length>3}.width", message)).toEqual([4]);
    expect(values("/lidar{points.@length>4}.width", message)).toEqual([]);
    expect(topLevelFields(parseMessagePath("/lidar{points.@length>3}.width")!)).toEqual(
      expect.arrayContaining(["points", "data", "fields", "point_step", "width"]),
    );
  });

  it("has nothing at a fraction, like any array", () => {
    const selection = pointSelection(pointsOf(cloud(XYZ, FOUR)))!;
    expect(selection.select(1.5, 1.5, []).length).toBe(0);
    expect(selection.select(1, 1, []).length).toBe(1);
  });

  it("keeps the message's own points", () => {
    expect(values("/marker.points[:].x", { points: [{ x: 1 }], fields: [] })).toEqual([1]);
    expect(values("/other.points", { data: new Uint8Array(2) })).toEqual([undefined]);
  });

  it("subscribes to the fields the points are read from", () => {
    expect(topLevelFields(parseMessagePath("/lidar.points[:]{x>1}.y")!)).toEqual(
      expect.arrayContaining(["points", "data", "fields", "point_step", "point_stride", "format"]),
    );
  });

  it("reads compressed clouds through a decoder", () => {
    const message = { format: "test", data: new Uint8Array(0) };
    addPointCloudDecoder((candidate) => (candidate === message ? cloud(XYZ, FOUR) : undefined));
    expect(values("/lidar.points[:].z", message)).toEqual([1, 0, 2, 3]);
  });

  it("acts as an array", () => {
    const points = pointsOf(cloud(XYZ, FOUR))!;
    expect(Array.isArray(points)).toBe(true);
    expect(points.map((point) => point.z)).toEqual([1, 0, 2, 3]);
    expect(JSON.parse(JSON.stringify(points))).toEqual(FOUR);
    expect(Object.keys(points)).toEqual(["0", "1", "2", "3"]);
    expect([...points]).toEqual(FOUR);
  });
});

describe("pointLayout", () => {
  it("cuts off points the data is too short for", () => {
    const message = cloud(XYZ, FOUR);
    expect(pointLayout({ ...message, data: message.data.subarray(0, 30) })?.count).toBe(2);
    expect(pointLayout({ ...message, point_step: 0 })).toBeUndefined();
  });

  it("leaves out fields it can't read", () => {
    const message = cloud(XYZ, FOUR);
    const fields = [
      ...message.fields,
      { name: "outside", offset: 12, datatype: 7, count: 1 },
      { name: "several", offset: 0, datatype: 7, count: 3 },
      { name: "unknown", offset: 0, datatype: 99, count: 1 },
    ];
    const layout = pointLayout({ ...message, fields })!;
    expect([...layout.columns.keys()]).toEqual(["x", "y", "z", "intensity"]);
  });
});

describe("parsing functions in filters", () => {
  it.each([
    ["/a.b[:]{@norm<2}", { path: [], modifiers: [{ name: "norm" }], operator: "<", value: 2n }],
    ["/a.b[:]{x.y.@abs >= 1.5}", { path: ["x", "y"], modifiers: [{ name: "abs" }], value: 1.5 }],
    [
      '/a.b[:]{@in("map").z<3}',
      {
        path: [],
        modifiers: [
          { type: "modifier", name: "in", args: [{ text: "map" }] },
          { type: "name", name: "z" },
        ],
      },
    ],
    ["/a.b[:]{x.@mul(2, $k).@abs<3}", { modifiers: [{ name: "mul" }, { name: "abs" }] }],
  ])("%s", (path, filter) => {
    expect(parseMessagePath(path)?.messagePath.at(-1)).toMatchObject(filter);
  });

  it("refuses other topics", () => {
    expect(messagePathSyntaxError("/a.b{x.@sub(/c.d)>1}")).toBeDefined();
  });

  it("works on any message", () => {
    const message = {
      items: [
        { v: { x: 3, y: 4 }, n: -5 },
        { v: { x: 0, y: 1 }, n: 1 },
      ],
    };
    expect(values("/a.items[:]{v.@norm>=5}.n", message)).toEqual([-5]);
    expect(values("/a.items[:]{n.@abs==5 or n.@sub(1)}.n", message)).toEqual([-5]);
  });
});

describe("pointFilterMask", () => {
  // The rule for every filter: the same as testing each point as an object
  const FILTERS = [
    "v>10",
    "v>=10",
    "v<10",
    "v<=10",
    "v==10",
    "v!=10",
    "v==-0.5",
    "v<0",
    "v<=0",
    "v>0",
    "v>=0",
    "v>0.1",
    "v<=0.1",
    "v!=0.1",
    "v<9007199254740993",
    "v>=-9007199254740993",
    `v==1${"0".repeat(309)}`,
    `v>1${"0".repeat(309)}`,
    "v==true",
    "v!=false",
    "v=='10'",
    "v!='abc'",
    "v<'abc'",
    "v==null",
    "v!=null",
    "v==NAME",
    "w>1",
    "w!=1",
    "w==null",
    "w.u==null",
    "not v",
    "not w",
    "v and x",
    "v or x>2",
    "v.@sign and x.@abs",
    "not (v>1 and x<0) or v==10",
    "@norm<2",
    "@norm!=5",
    "@norm>=3",
    "@magnitude.@mul(2)>4",
    "@min(x, v)<0",
    "@max(x, y)>1",
    "@norm(x, y)<=2",
    "@norm(x, v, 3)>5",
    "@sum(x, v, 2)>10",
    "@mean(x, y).@abs<=1",
    "@sum(x, nothing)>1",
    "@sum(x, nothing)!=1",
    "v.@min(3)>2",
    "v.@min(3)!=3",
    "x.@max(1, 2)==2",
    "@norm>1 and v>5",
    "x.@abs<=1",
    "v.@round==0",
    "v.@round(1)==0.1",
    "v.@degrees>100",
    "v.@nonsense>1",
    "v.@nonsense==null",
    "v.@max(3)==3",
    "==1",
    "!=1",
    "x - y>1",
    "v - 1<x * 2",
    "2 >= v",
    "v / x>1 or not v ** 2 <= x + 3",
    "(x - y).@abs==2 and v != y",
    "x % 3==1",
    "-x % -3 == y",
    "(v)>1",
    "@norm - x>1",
    "x + nope<9",
    "v",
    "(v)",
    "v.abs()",
    "nope",
    "not v",
    "not nope",
    "not nope==1",
    "not nope==null",
    "not v==nope",
    "not ((v) and v + x!=1)",
    "not (v).abs()",
    "v - 1<1 or not (v.sqrt())",
    "not (v - x)",
    "not (v + x>1)",
    "not (nope + 1).abs()",
    "not (nope==1 and v>1)",
    "not (nope==1 or v>1)",
    "not (v>1 and not (x<2 or nope))",
    "x>0 or not x + nope<9",
    "not (x + nope<9 and x>0)",
    'not v=="1"',
    "(x > 1) == (y > 1)",
  ];
  const NUMBERS = [
    0,
    -0,
    1,
    10,
    11,
    9,
    100,
    127,
    0.1,
    -0.5,
    -1,
    -128,
    1e9,
    NaN,
    Infinity,
    -Infinity,
  ];
  // 70 points: more than two words of the mask
  const points = Array.from({ length: 70 }, (_, i) => ({
    x: ((i * 7) % 11) - 5,
    y: (i % 5) - 2,
    v: NUMBERS[i % NUMBERS.length]!,
    z: NUMBERS[(i * 3) % 14]!,
  }));

  const check = (types: Record<string, Type>, options: Options) => {
    const layout = pointLayout(cloud(types, points, options))!;
    expect(layout.count).toBe(70);
    for (const text of FILTERS) {
      const filter = parseMessagePath(`/t.points[:]{${text}}`)!.messagePath.at(
        -1,
      ) as MessagePathFilter;
      const expected = points.flatMap((_, i) =>
        filterMatches(filter, pointAt(layout, i)) ? [i] : [],
      );
      const mask = pointFilterMask(layout, filter);
      expect([text, ...pointIndexes(mask)]).toEqual([text, ...expected]);
      expect(countPoints(mask)).toBe(expected.length);
      const packed = pointFilterMask(packPointFields(layout, Object.keys(types)), filter);
      expect([text, ...pointIndexes(packed)]).toEqual([text, ...expected]);
    }
  };

  // eslint-disable-next-line vitest/expect-expect -- `check` has the assertions
  it.each(FOXGLOVE)("matches filterMatches for %s", (type) => {
    const types = { x: "Float32", y: "Float32", v: type } as const;
    check(types, { schema: "foxglove" });
    check(types, { schema: "foxglove", shift: 1 });
    check({ ...types, z: "Float32" }, { schema: "foxglove" });
    if (type !== "Float16") {
      check(types, { bigEndian: true });
      check(types, { width: 7, padding: 3 });
      check(types, { width: 35, padding: 4, bigEndian: true });
    }
  });

  it("reads what was written", () => {
    const types = { x: "Float32", y: "Int16", v: "Float64" } as const;
    for (const options of [{}, { bigEndian: true }, { width: 7, padding: 5 }, { shift: 3 }]) {
      const layout = pointLayout(cloud(types, points, options))!;
      expect(points.map((_, i) => pointAt(layout, i))).toEqual(
        points.map(({ x, y, v }) => ({ x, y, v })),
      );
    }
  });

  it("compares 32-bit floats exactly, without rounding the constant", () => {
    // 0.1 as a 32-bit float is a little above 0.1
    const layout = pointLayout(cloud({ v: "Float32" }, [{ v: 0.1 }]))!;
    const mask = (text: string) =>
      pointFilterMask(
        layout,
        parseMessagePath(`/t.points[:]{${text}}`)!.messagePath.at(-1) as MessagePathFilter,
      )[0];
    expect([mask("v>0.1"), mask("v==0.1"), mask("v<=0.1")]).toEqual([1, 0, 0]);
  });
});

describe("pointNumbers", () => {
  const points = Array.from({ length: 5000 }, (_, i) => ({ x: i, y: -i, z: 1 }));
  const layout = pointLayout(cloud({ x: "Float32", y: "Float32", z: "Float32" }, points))!;
  const filterOf = (text: string) =>
    parseMessagePath(`/c.points[:]{${text}==0}`)!.messagePath[2] as MessagePathFilter;

  it("gives the number of every point", () => {
    expect(Array.from(pointNumbers(layout, filterOf("y.@abs.@add(1)")))).toEqual(
      points.map((_, i) => i + 1),
    );
    const distances = pointNumbers(layout, filterOf("@norm"), { first: 2999, count: 2001 });
    expect(distances).toHaveLength(2001);
    expect(distances[2000]).toBeCloseTo(Math.hypot(4999, 4999, 1), 6);
  });

  it("gives a part of a value", () => {
    const fields = { x: "Float32", y: "Float32", z: "Float32", w: "Float32" } as const;
    const turned = cloud(fields, [
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 1, y: 0, z: 0, w: 0 },
    ]);
    const roll = pointNumbers(pointLayout(turned)!, filterOf("@rpy.roll"));
    expect([...roll].map(Math.abs)).toEqual([0, Math.PI]);
  });

  it("gives NaN for what a point doesn't have", () => {
    expect(Array.from(pointNumbers(layout, filterOf("nope"), { count: 2 }))).toEqual([NaN, NaN]);
  });
});

describe("expressions over all points", () => {
  const points = [5, 3, 4, 8].map((t, i) => ({ t, x: i }));
  const layout = pointLayout(cloud({ t: "Float64", x: "Float32" }, points))!;
  const matches = (text: string) => {
    const path = parseMessagePath(`/c.points[:]{${text}}`)!;
    return [...pointIndexes(pointFilterMask(layout, path.messagePath[2] as MessagePathFilter))];
  };

  it.each([
    ["t - (t).@min<2", [1, 2]],
    ["t - (points[:].t).@min<2", [1, 2]],
    ["t - t.@min<2", [1, 2]],
    ["t - points[:].t.@min<2", [1, 2]],
    ["t - /c.points[:].t.@min<2", [1, 2]],
    ["t.@min>2 and x==1", [1]],
    ["t.@min>3", []],
    ["t.@min!=null", [0, 1, 2, 3]],
    ["t.@min==null", []],
    ["x.@min or x==2", [2]], // the smallest is 0
    ["t.@min and x>0", [1, 2, 3]],
    ["not t == t.@max.@sub(5)", [0, 2, 3]],
    ["t>=points[0:1].t.@max", [0, 3]],
    ["t>points[:]{t - t.@min<2}.t.@max", [0, 3]],
    ["t.@min(4)==4", [0, 2, 3]], // a limit for each point
    ["t - (/c.points[:].t).@min<2", [1, 2]],
    ["t == ((t).@max)", [3]],
    ["t>(t).@mean", [3]],
    ["t<points[0].t", [1, 2]],
    ["t>=(points[0:1].t).@max", [0, 3]],
    ["t>(points[:]{x>=1 and x<3}.t).@max", [0, 3]],
    ["(t - 3).@max - t == -3", [3]],
    ["(points[:].t).@length==4 and x==1", [1]],
    ["t<points[9].t", []],
    ["t - 1<points[0:1].t", []], // several numbers
    ["t - 1", []], // no condition
  ])("matches %s", (text, expected) => {
    expect(matches(text)).toEqual(expected);
  });

  it("works in paths, where the filter still sees points that others hide", () => {
    const message = cloud({ t: "Float64", x: "Float32" }, points);
    const valuesOf = (text: string) => messagePathValues(parseMessagePath(text)!, message);
    expect(valuesOf("/c.points[:]{t - (t).@min<2}.x")).toEqual([1, 2]);
    expect(valuesOf("/c.points[:]{x>1}{t - (t).@min<2}.x")).toEqual([2]);
    expect(valuesOf("(/c.points[:]{t - (/c.points[:].t).@min<2}.x).@max")).toEqual([2]);
    expect(valuesOf("/c.points[2]{t - t.@min<2}.x")).toEqual([2]);
    expect(valuesOf("/c.points[0]{t - t.@min<2}.x")).toEqual([]);
    expect(valuesOf("/c.points[-1]{t.@max==8}.x")).toEqual([3]);
    expect(valuesOf("/c.points[9]{t.@max==8}.x")).toEqual([]);
    expect(valuesOf("/c.points[2]{x>1}{t - t.@min<2}.x")).toEqual([2]);
    expect(valuesOf("/c.points[0]{t - t.@min<2}")).toEqual([]);
    expect(valuesOf("/c.points[9]{t - t.@min<2}")).toEqual([]);
  });
});

describe("expressions in filters of other arrays", () => {
  const items = [
    { a: 1, b: 2, values: [1, 5], points: [{ x: 7 }] },
    { a: 3, b: 2, values: [2], points: [{ x: 9 }] },
  ];
  const valuesOf = (text: string) =>
    messagePathValues(parseMessagePath(`/t.items[:]{${text}}.a`)!, { items });

  it.each([
    ["a - 1<b", [1]],
    ["a - 1>=b", [3]],
    ["(values[:]).@max - a>0", [1]],
    ["values[0] * 2 == a + 1", [1, 3]],
    ["(points[:].x).@max>8", [3]], // their own field `points`
    ["a - nope<9", []],
    ["a - 1", []],
    ["a - 1<$unset", []],
    ["a - 1</t.limit", []],
  ])("matches %s", (text, expected) => {
    expect(valuesOf(text)).toEqual(expected);
  });

  it("reduces the arrays in elements that are only called points", () => {
    const message = { points: items };
    const shown = (text: string) =>
      messagePathValues(parseMessagePath(`/t.points[:]{${text}}.a`)!, message);
    expect(shown("values.@max>4")).toEqual([1]);
    expect(shown("values.@max - a<0")).toEqual([3]);
  });

  it("treat missing values and types like filters without math", () => {
    const list = [
      { a: 1, ok: true, name: "in", text: "2", values: [] },
      { a: 2, ok: false, name: "", text: "5", values: [9] },
    ];
    const shown = (name: string, text: string) =>
      messagePathValues(parseMessagePath(`/t.${name}[:]{${text}}.a`)!, { [name]: list });
    for (const name of ["points", "items"]) {
      expect(shown(name, "values.@max>1 or a==1")).toEqual([1, 2]);
      // An empty list has no largest value, which `not` doesn't change
      expect(shown(name, "not values.@max>1")).toEqual([]);
      expect(shown(name, "a - 1<9 and ok==true")).toEqual([1]);
      // Numbers, texts and booleans never match each other, not even with !=
      expect(shown(name, "ok==1")).toEqual([]);
      expect(shown(name, "a - 1<9 and ok==1")).toEqual([]);
      expect(shown(name, "a - 1<9 and name")).toEqual([1]);
      expect(shown(name, "nope - 1<9 or ok!=true")).toEqual([2]);
      expect(shown(name, "nope - 1<9 or ok!=1")).toEqual([]);
      expect(shown(name, "not values.@max - 1>1")).toEqual([]);
      expect(shown(name, "values!=null and a - 1<9")).toEqual([1, 2]);
      expect(shown(name, "nope==null and a - 1<1")).toEqual([1]);
      expect(shown(name, "text>3 and a - 1<9")).toEqual([]);
      expect(shown(name, 'text>"3" and a - 1<9')).toEqual([2]);
    }
  });

  it("knows what they read", () => {
    expect(topLevelFields(parseMessagePath("/t{a - b>1}.c")!)).toEqual(["a", "b", "c"]);
    expect(hasVariables(parseMessagePath("/t.items[:]{a - $x>1}.a")!)).toBe(true);
    expect(hasVariables(parseMessagePath("/t.items[:]{a - 1>1}.a")!)).toBe(false);
  });
});

describe("points in another frame", () => {
  const layout = pointLayout(cloud(XYZ, FOUR))!;
  const filterOf = (text: string) =>
    parseMessagePath(`/c.points[:]{${text}}`)!.messagePath[2] as MessagePathFilter;
  // Turned by 90 degrees to the left, then moved: x = 10 - y, y = x, z = z + 0.5
  const frames = new Map([["map", [0, -1, 0, 10, 1, 0, 0, 0, 0, 0, 1, 0.5]]]);
  const matches = (text: string, known = frames) => [
    ...pointIndexes(pointFilterMask(layout, filterOf(text), known)),
  ];

  it.each([
    ['@in("map").x<10', [1, 3]],
    ['@in("map").y>0', [1, 3]],
    ['@in("map").z<=1.5', [0, 1]],
    ['@in("map").z.@mul(2)==5', [2]],
    ['@in("map").@norm(x, y)<10', [1, 3]],
    ['@in("map").@norm<9', [1]],
    ['@in("map").x<10 and intensity>20', [3]],
    ['z<1 or not @in("map").x<10', [0, 1, 2]],
    ['not @in("map").y', [0]],
    ['@in("map").intensity>0', []],
    ['@in("map").x!=10', [1, 3]],
  ])("compares %s", (text, expected) => {
    expect(matches(text)).toEqual(expected);
  });

  it("has nothing to compare without a transform", () => {
    expect(matches('@in("map").x<10', new Map())).toEqual([]);
    expect([...pointNumbers(layout, filterOf('@in("map").x==0'))]).toEqual([NaN, NaN, NaN, NaN]);
  });

  it("gives the numbers there", () => {
    expect([...pointNumbers(layout, filterOf('@in("map").x==0'), { frames })]).toEqual([
      10, 6, 10, 9,
    ]);
    const some = { frames, first: 1, count: 2 };
    expect([...pointNumbers(layout, filterOf('@in("map").z.@mul(2)==0'), some)]).toEqual([1, 5]);
  });

  it("names the frames of a filter once", () => {
    const text = '@in("map").x>1 and (@in("odom").z<1 or @in("map").z<1) or x>1';
    expect(filterFrames([filterOf(text)])).toEqual(["map", "odom"]);
  });
});

describe("writePointWords", () => {
  const f32 = (numbers: number[]) => Array.from(new Uint32Array(new Float32Array(numbers).buffer));

  it("keeps every number in the word of its type", () => {
    const points = [
      { a: -1.5, b: -7, c: 4294967295, d: -2147483647 },
      { a: 2.5, b: 9, c: 16777217, d: 5 },
      { a: NaN, b: 0, c: 0, d: 0 },
    ];
    const types = { a: "Float32", b: "Int16", c: "Uint32", d: "Int32" } as const;
    const variants: Options[] = [{}, { shift: 1 }, { width: 1, padding: 3 }, { bigEndian: true }];
    for (const options of variants) {
      const layout = pointLayout(cloud(types, points, options))!;
      const fields = ["c", "a", "d", "b"].map((name) => ({
        name,
        type: pointWordType(layout.columns.get(name)!.type)!,
      }));
      const out = new Uint32Array(12);
      expect(writePointWords(layout, fields, out)).toBe(true);
      expect(Array.from(out)).toEqual([
        ...[4294967295, ...f32([-1.5]), 2147483649, ...f32([-7])],
        ...[16777217, ...f32([2.5]), 5, ...f32([9])],
        ...[0, ...f32([NaN]), 0, 0],
      ]);
    }
  });

  it("copies clouds that are already laid out like that", () => {
    const points = [
      { x: 1, y: -2 },
      { x: 3, y: 4 },
    ];
    const layout = pointLayout(cloud({ x: "Float32", y: "Float32" }, points))!;
    const [x, y] = [{ name: "x", type: "f32" } as const, { name: "y", type: "f32" } as const];
    const out = new Uint32Array(5).fill(9);
    writePointWords(layout, [x, y], out);
    expect(Array.from(out)).toEqual([...f32([1, -2, 3, 4]), 9]);
    writePointWords(layout, [y, x], out);
    expect(Array.from(out)).toEqual([...f32([-2, 1, 4, 3]), 9]);
  });

  it("has no word for doubles and says when a field is missing", () => {
    expect(pointWordType("float64")).toBeUndefined();
    const layout = pointLayout(cloud({ x: "Float32" }, [{ x: 1 }]))!;
    expect(writePointWords(layout, [{ name: "z", type: "f32" }], new Uint32Array(1))).toBe(false);
  });
});

describe("expressions as in other paths", () => {
  const points = [
    { x: 1, t: 5 },
    { x: 1, t: 3 },
    { x: 1, t: 4 },
    { x: 1, t: 8 },
  ];
  const data = new Uint8Array(new Float32Array(points.flatMap(({ x, t }) => [x, t])).buffer);
  const small = {
    width: points.length,
    height: 1,
    point_step: 8,
    row_step: data.length,
    is_bigendian: false,
    fields: ["x", "t"].map((name, i) => ({ name, offset: i * 4, datatype: 7, count: 1 })),
    data,
  };

  it.each([
    // A number has no sum
    ["{(t.@min.@sum)==12}", []],
    ["{(t).@min.@mul(2)==6}", [5, 3, 4, 8]],
    // No point is that far, so there is no smallest one
    ["{t - points[:]{x>99}.t.@min != 0}", []],
    ["{(points[:]{x>99}.t).@min != null}", []],
    ["{(points[:]{x>99}.t).@min == null}", [5, 3, 4, 8]],
    ["{not (t - points[:]{x>99}.t.@min != 0)}", []],
    // What numbers alone can't tell
    ["{t>mean([3, 5])}", [5, 8]],
    ["{t == [x, 5].max()}", [5]],
    ["{float(t - 0)>4}", [5, 8]],
    ['{(t - 0).string() == "4"}', [4]],
    ['{(t - 0).string() == "4" or t - 1>6}', [4, 8]],
    ["{atan2(x, true)>0}", []],
    ['{atan2(x, "1")>0}', []],
    ["{atan2(x, t)>0.15}", [5, 3, 4]],
    ["{t.sub(x, x)==3}", [5]],
    ["{(t)<null}", []],
    ["{(t)!=null}", [5, 3, 4, 8]],
    // Texts, like a variable, stay texts
    ['{t - 1<9 and ("2" < "10")}', []],
    ['{t - 1>3 and ("a" == "a")}', [5, 8]],
  ])("selects by %s", (filter, expected) => {
    expect(messagePathValues(parseMessagePath(`/c.points[:]${filter}.t`)!, small)).toEqual(
      expected,
    );
  });
});

it("compares a condition with true", () => {
  const items = [
    { ok: true, a: 1 },
    { ok: false, a: 2 },
  ];
  const read = (path: string) => messagePathValues(parseMessagePath(path)!, { items });
  expect(read("/t.items[:]{(ok == true) == true}.a")).toEqual([1]);
  expect(read("/t.items[:]{(a > 1) == false}.a")).toEqual([1]);
  expect(read("/t.items[:]{(a > 1) == 1}.a")).toEqual([]);
});
