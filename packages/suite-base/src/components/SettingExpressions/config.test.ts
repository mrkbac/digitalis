// SPDX-License-Identifier: MPL-2.0

import { followListChanges, settingExpressions } from "./config";

const linked = (index: number, expression = "$c") => ({
  path: ["paths", String(index), "color"],
  expression,
});

describe("settingExpressions", () => {
  it("skips what a layout file got wrong", () => {
    expect(settingExpressions({ settingExpressions: "x" })).toEqual([]);
    expect(
      settingExpressions({ settingExpressions: [linked(0), undefined, { path: "a" }] }),
    ).toEqual([linked(0)]);
  });
});

describe("followListChanges", () => {
  const [a, b, c] = [{ value: "/a" }, { value: "/b" }, { value: "/c" }];
  const change = (before: unknown[], after: unknown[], index = 1) =>
    followListChanges(
      { paths: before, settingExpressions: [linked(index)] },
      { paths: after, settingExpressions: [linked(index)] },
    ).settingExpressions;

  it("follows a moved, inserted-before or shifted item", () => {
    expect(change([a, b, c], [b, a, c])).toEqual([linked(0)]);
    expect(change([a, b], [c, a, b])).toEqual([linked(2)]);
    expect(change([a, b, c], [b, c])).toEqual([linked(0)]);
  });

  it("follows an item that gets its automatic color while it moves", () => {
    const [plain, colored] = [
      { value: "/b", color: undefined },
      { value: "/b", color: "red" },
    ];
    expect(change([a, plain], [colored, a])).toEqual([linked(0)]);
  });

  it("drops the link of a removed item", () => {
    expect(change([a, b, c], [a, c])).toEqual([]);
  });

  it("keeps the link of an item edited in place", () => {
    const before = { paths: [a, b], settingExpressions: [linked(1)] };
    const after = { paths: [a, { value: "/other" }], settingExpressions: [linked(1)] };
    expect(followListChanges(before, after)).toBe(after);
  });

  it("tells equal items apart", () => {
    const twin = { ...b };
    expect(change([b, twin], [twin])).toEqual([linked(0)]);
    expect(change([b, twin], [twin], 0)).toEqual([]);
  });
});
