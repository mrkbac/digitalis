// SPDX-License-Identifier: MPL-2.0

import { mergeChanges } from "./mergeChanges";

describe("mergeChanges", () => {
  it("keeps what changed elsewhere, also in nested objects", () => {
    const before = { visible: true, style: { color: "red", width: 1 }, old: 1 };
    const after = { visible: true, style: { color: "blue", width: 1 }, added: [1] };
    const latest = { visible: false, style: { color: "red", width: 2 }, old: 1 };

    expect(mergeChanges(before, after, latest)).toEqual({
      visible: false,
      style: { color: "blue", width: 2 },
      added: [1],
    });
  });

  it("returns the latest value itself when nothing changed", () => {
    const latest = { a: 2 };
    expect(mergeChanges({ a: 1 }, { a: 1 }, latest)).toBe(latest);
  });

  it("replaces arrays and values of another kind as a whole", () => {
    expect(mergeChanges({ a: [1, 2] }, { a: [1] }, { a: [1, 2, 3] })).toEqual({ a: [1] });
    expect(mergeChanges({ a: 1 }, { a: { b: 1 } }, { a: 2 })).toEqual({ a: { b: 1 } });
    expect(mergeChanges({}, { a: 1 }, undefined)).toEqual({ a: 1 });
  });
});
