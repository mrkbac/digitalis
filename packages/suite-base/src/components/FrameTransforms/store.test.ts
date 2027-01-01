// SPDX-License-Identifier: MPL-2.0

import { usesFrames } from "./store";

describe("usesFrames", () => {
  it.each<[path: string, expected: boolean]>([
    ['/a.p.in("map").x', true],
    ['/a.p.@in("map").x', true],
    ['/c.points[:]{in("map").z<3}', true],
    ["/a.min()", false],
    ["/a.in.x", false],
  ])("%s", (path, expected) => {
    expect(usesFrames(path)).toBe(expected);
  });
});
