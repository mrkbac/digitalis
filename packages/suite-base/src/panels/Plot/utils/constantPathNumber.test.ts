// SPDX-License-Identifier: MPL-2.0

import { constantPathNumber } from "./constantPathNumber";

describe("constantPathNumber", () => {
  it.each<[path: string, expected: number | undefined]>([
    ["1.5", 1.5],
    ["+5", 5],
    [" -2 ", -2],
    ["0xFF", 255],
    ["1_000", 1000],
    ["2 * 4", 8],
    ["true", 1],
    ["[4, 7][1]", 7],
    ["$limit * 2", 20],
    ["$limits[1]", 3],
    // Without one number
    ["$unset", undefined],
    ["null", undefined],
    ["1 / 0", undefined],
    ['concat("a", "b")', undefined],
    ["/a.x", undefined],
    ["", undefined],
  ])("%s", (path, expected) => {
    expect(constantPathNumber(path, { limit: 10, limits: [1, 3] })).toBe(expected);
  });
});
