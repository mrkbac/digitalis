// SPDX-License-Identifier: MPL-2.0

import { messageToPeekFields } from "./peekFields";

const options = { limit: 10, formatTime: () => "12:00" };
const lines = (message: unknown, limit = 10) =>
  messageToPeekFields(message, { ...options, limit }).fields.map(
    ({ label, value }) => `${label}: ${value}`,
  );

describe("messageToPeekFields", () => {
  it("lists nested values, with the numbers of a vector and a time on one line", () => {
    // Given
    const message = {
      header: { stamp: { sec: 1_700_000_000, nanosec: 0 }, frame_id: "map" },
      pose: { pose: { position: { x: 1, y: -2.5, z: 0 } } },
      elapsed: { sec: 3, nsec: 500_000_000 },
      ratio: Math.fround(0.1),
      is_valid: false,
      note: "",
    };

    // When / Then
    expect(lines(message)).toEqual([
      "header.stamp: 12:00",
      "header.frame_id: map",
      "pose.position: x 1.000  y -2.500  z 0.000",
      "elapsed: 3.5 s",
      "ratio: 0.1",
      "is_valid: false",
      'note: ""',
    ]);
  });

  it("shows the length of lists, and the first of their objects", () => {
    // Given
    const message = {
      transforms: [{ child: "a" }, { child: "b" }],
      ranges: new Float32Array([1, 2, 3, 4, 5]),
      names: [],
      data: new Uint8Array(1500),
    };

    // When / Then
    expect(lines(message)).toEqual([
      "transforms: 2 items",
      "transforms[0].child: a",
      "ranges: (5) [1, 2, 3, 4, …]",
      "names: (0) []",
      "data: 1,500 bytes",
    ]);
  });

  it("cuts a long text", () => {
    // Given / When / Then
    expect(lines({ text: "a\n".repeat(5000) })).toEqual([`text: ${"a\n".repeat(9)}a…`]);
    expect(lines({ text: "one line\n" })).toEqual(["text: one line\n"]);
  });

  it("counts the values it leaves out", () => {
    // Given / When
    const { fields, moreCount } = messageToPeekFields(
      { a: 1, b: 2, c: 3 },
      { ...options, limit: 2 },
    );

    // Then
    expect(fields.map(({ path }) => path)).toEqual(["a", "b"]);
    expect(moreCount).toBe(1);
  });
});
