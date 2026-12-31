// SPDX-License-Identifier: MPL-2.0

import { detailRows, splitNumber } from "./detailRows";

describe("detailRows", () => {
  it("puts times and positions in one row and shows only the length of lists", () => {
    const rows = detailRows(
      {
        header: { frame_id: "map", stamp: { sec: 5, nsec: 250_000_000 } },
        pose: { position: { x: 1, y: -2.5, z: 0 } },
        poses: [1, 2, 3],
        empty: [],
        lifetime: { sec: 0, nsec: 0 },
        is_set: false,
        missing: undefined,
      },
      "UTC",
    );
    expect(rows.map(({ key, value }) => [key, String(value).replaceAll(/ +/g, " ")])).toEqual([
      ["frame_id", "map"],
      ["stamp", "5.250000000 s"],
      ["pose.position", "1.000 -2.500 0.000"],
      ["poses", "[3]"],
      ["is_set", "false"],
    ]);
  });

  it("lists the metadata of an entity first", () => {
    const details = { id: "car", metadata: [{ key: "speed", value: "3" }] };
    expect(detailRows(details, undefined)).toEqual([
      { key: "speed", value: "3" },
      { key: "id", value: "car" },
    ]);
  });

  it("keeps values that are still being read", () => {
    expect(detailRows({ intensity: undefined }, undefined, { isLoading: true })).toEqual([
      { key: "intensity", value: undefined },
    ]);
  });
});

describe("splitNumber", () => {
  it.each([
    [1.23456, "1", ".235"],
    [-0.5, "-0", ".500"],
    [42, "42", ""],
    [0.00012, "1.2e-4", ""],
    [NaN, "NaN", ""],
  ])("rounds %s", (value, whole, fraction) => {
    expect(splitNumber(value)).toEqual({ whole, fraction });
  });

  it("shows a float32 as it was recorded", () => {
    expect(splitNumber(Math.fround(1.54), { isExact: true })).toEqual({
      whole: "1",
      fraction: ".54",
    });
    expect(splitNumber(1234567.5, { isExact: true })).toEqual({ whole: "1234567", fraction: ".5" });
    expect(splitNumber(0.123456789012, { isExact: true }).fraction).toBe(".123456789012");
  });
});
