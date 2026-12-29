// SPDX-License-Identifier: MPL-2.0

import { describe, expect, it } from "vitest";

import { uniqueNames } from "./names";

describe("uniqueNames", () => {
  it.each([
    [["/data/a.mcap"], ["a.mcap"]],
    [
      ["/data/a.mcap", "/data/b.mcap"],
      ["a.mcap", "b.mcap"],
    ],
    [
      ["/data/run1/bags/a.mcap", "/data/run2/bags/a.mcap"],
      ["run1/bags/a.mcap", "run2/bags/a.mcap"],
    ],
    [[], []],
  ])("shortens %j", (files, names) => {
    expect(uniqueNames(files, "/")).toEqual(names);
  });
});
