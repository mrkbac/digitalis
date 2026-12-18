/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";

/** Evaluates the max-width, max-height and pointer features the hook's query uses. */
function mockViewport(width: number, height: number, pointer: "fine" | "coarse"): void {
  const matches = (query: string) =>
    query
      .replace(/^@media\s*/, "")
      .split(",")
      .some((part) =>
        [...part.matchAll(/\(([\w-]+):\s*([\w.]+)\)/g)].every(([, feature, value]) => {
          switch (feature) {
            case "max-width":
              return width <= parseFloat(value!);
            case "max-height":
              return height <= parseFloat(value!);
            case "pointer":
              return pointer === value;
            default:
              throw new Error(`unexpected media feature ${feature}`);
          }
        }),
      );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe("useNarrowWindow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["phone, portrait", 375, 812, "coarse", true],
    ["phone, landscape", 812, 375, "coarse", true],
    ["desktop window made narrow", 500, 900, "fine", true],
    ["short desktop window (devtools docked)", 1440, 480, "fine", false],
    ["tablet", 1024, 768, "coarse", false],
    ["desktop", 1280, 800, "fine", false],
  ] as const)("%s", (_name, width, height, pointer, narrow) => {
    mockViewport(width, height, pointer);
    expect(renderHook(() => useNarrowWindow()).result.current).toBe(narrow);
  });
});
