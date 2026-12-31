// SPDX-License-Identifier: MPL-2.0

import { packPointFields, pointIndexes, pointLayout } from "@digitalis/message-path";
import { parsePointFilter } from "@digitalis/suite-base/components/MessagePathSyntax/parsePointFilter";

import { createPointFilter, pointFilterMask, scanFilterMask } from "./pointFilter";

const POINTS = [
  [0, 0, 0, 5],
  [3, 4, 1, 20],
  [-1, 0, 2, 30],
  [8, 1, 3, 40],
];

function filterOf(text: string, names: readonly string[]) {
  const { filters = [] } = parsePointFilter(text, names) as Partial<
    Extract<ReturnType<typeof parsePointFilter>, { filters: unknown }>
  >;
  return createPointFilter(text, filters, new Map(), names)!;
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

describe("scanFilterMask", () => {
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
        const mask = scanFilterMask(filter, positions, packPointFields(layout, filter.fields));
        expect([names, ...pointIndexes(mask!)]).toEqual([
          names,
          ...pointIndexes(pointFilterMask(filter, layout)!),
        ]);
      }
    },
  );
});
