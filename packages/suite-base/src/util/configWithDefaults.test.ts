// SPDX-License-Identifier: MPL-2.0

import { configWithDefaults } from "./configWithDefaults";

const defaults = { list: [1], map: {}, text: "a", size: 2, on: true, unset: undefined };

describe("configWithDefaults", () => {
  it("keeps saved values of the default's type and values without a default", () => {
    const saved = {
      list: [],
      map: { a: 1 },
      text: "",
      size: 0,
      on: false,
      unset: [3],
      extra: null,
    };
    expect(configWithDefaults(defaults, saved)).toEqual(saved);
  });

  it("replaces values of another type", () => {
    expect(
      configWithDefaults(defaults, { list: {}, map: [], text: 5, size: null, on: "yes" }),
    ).toEqual(defaults);
  });

  it("keeps a value that was explicitly unset", () => {
    expect(configWithDefaults(defaults, { size: undefined }).size).toBeUndefined();
  });

  it.each([undefined, null, "text", 3, []])("uses the defaults for %j", (saved) => {
    expect(configWithDefaults(defaults, saved)).toEqual(defaults);
  });
});
