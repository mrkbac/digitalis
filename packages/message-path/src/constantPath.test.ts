// SPDX-License-Identifier: MPL-2.0

import { constantPathValues, parseConstantPath } from "./constantPath";

describe("constantPathValues", () => {
  it.each<[path: string, expected: unknown[]]>([
    ["0xFF", [255n]],
    ["-2", [-2n]],
    ["-.5", [-0.5]],
    ["-2 * 4", [-8n]],
    ["true", [true]],
    ["null", [null]],
    ["NULL", [null]],
    ["null == null", [true]],
    ["[1, 2]", [[1n, 2n]]],
    ["[1, 2][1]", [2n]],
    ["norm([3, 4])", [5]],
    ['concat("stand", "by")', ["standby"]],
    ["[1.5, 2].sum()", [3.5]],
    ["[2, 1.5].sum()", [3.5]],
    ["[1.5, 2].norm()", [2.5]],
    ["[2, 1.5].norm()", [2.5]],
    ["[1.5, 2].max()", [2n]],
    // Without a value
    ["$unset * 2", []],
  ])("%s", (path, expected) => {
    expect(constantPathValues(parseConstantPath(path)!)).toEqual(expected);
  });
});

describe("parseConstantPath", () => {
  it.each([
    "(2).derivative() * 3",
    "(2 * 4).unwrap()",
    "/a.x",
    "a",
    "-a",
    "2 * /a.x",
    "2d/scan.x",
    "2 *",
    "",
  ])("skips %s", (path) => {
    expect(parseConstantPath(path)).toBeUndefined();
  });
});
