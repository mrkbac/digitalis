// SPDX-License-Identifier: MPL-2.0

import type { Dataset } from "../types";
import { packDataset, packedBuffers, unpackDataset } from "./packedDataset";

const dataset = (points: { x: number; y: number; value: unknown }[]) =>
  ({ borderColor: "red", showLine: true, data: points }) as unknown as Dataset;

describe("packedDataset", () => {
  it.each([
    ["no points", []],
    [
      "plain numbers with a line break",
      [
        { x: 0, y: 1.5, value: 1.5 },
        { x: NaN, y: NaN, value: NaN },
        { x: 2, y: -0, value: -0 },
      ],
    ],
    [
      "values that differ from the plotted number",
      [
        { x: 0, y: 1, value: true },
        { x: 1, y: 2, value: 2n },
        { x: 2, y: NaN, value: null },
        { x: 3, y: 4, value: "4" },
        { x: 4, y: 5.5, value: { sec: 5, nsec: 500_000_000 } },
      ],
    ],
  ])("arrives unchanged in another thread: %s", (_name, points) => {
    const original = dataset(points);
    const packed = packDataset(original);
    const received = structuredClone(packed, { transfer: packedBuffers([undefined, packed]) });

    expect(packed.points.x).toHaveLength(0); // handed over, not copied
    expect(unpackDataset(received)).toEqual(original);
  });

  it("sends the values only if they differ from the plotted numbers", () => {
    expect(packDataset(dataset([{ x: 0, y: 1, value: 1 }])).points.values).toBeUndefined();
    expect(packDataset(dataset([{ x: 0, y: 1, value: true }])).points.values).toEqual([true]);
  });

  it("moves the drawn points of a scaled series and keeps their values", () => {
    const original = {
      ...dataset([
        { x: 0, y: 1, value: 1 },
        { x: 1, y: NaN, value: NaN },
        { x: 2, y: 2, value: "2" },
      ]),
      transform: { scale: 10, offset: 5 },
    };
    const expected = [
      { x: 0, y: 15, value: 1 },
      { x: 1, y: NaN, value: NaN },
      { x: 2, y: 25, value: "2" },
    ];
    expect(unpackDataset(packDataset(original)).data).toEqual(expected);
    expect(unpackDataset(original).data).toEqual(expected);
    expect(original.data[0]!.y).toBe(1);
  });

  it("leaves datasets alone that were not packed", () => {
    const original = dataset([{ x: 0, y: 1, value: 1 }]);
    expect(unpackDataset(original)).toBe(original);
    expect(packedBuffers([original])).toEqual([]);
  });
});
