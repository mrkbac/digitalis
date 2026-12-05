// SPDX-License-Identifier: MPL-2.0

import { transpileAnalysis } from "./transpileAnalysis";

describe("transpileAnalysis", () => {
  it("strips TypeScript types", () => {
    const result = transpileAnalysis(
      "const seen = new Set<string>();\nfunction process(value: any, path: string) { seen.add(path); }\nfunction finish() { return [...seen]; }",
    );
    expect(result).toEqual({ js: expect.stringContaining("new Set();") });
    expect(result).toEqual({ js: expect.stringContaining("function process(value, path)") });
  });

  it("refuses imports and exports, with the line", () => {
    expect(
      transpileAnalysis('import { Input } from "./types";\nexport default function script() {}'),
    ).toEqual({ error: expect.stringContaining("line 1: no imports or exports") });
    expect(transpileAnalysis("let a = 1;\nexport function process() {}")).toEqual({
      error: expect.stringContaining("line 2: no imports or exports"),
    });
  });

  it("names syntax errors", () => {
    expect(transpileAnalysis("function process(value) { return (; }")).toEqual({
      error: expect.stringMatching(/^Syntax error:\nline 1: /),
    });
  });
});
