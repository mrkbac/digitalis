// SPDX-License-Identifier: MPL-2.0

import { endsInOpenFence, formatCost, isNearBottom, splitBlocks } from "./ChatHistory";

describe("formatCost", () => {
  it("shows tiny costs as a bound, not in exponent notation", () => {
    expect(formatCost(0.00000042)).toBe("<$0.0001");
    expect(formatCost(0.00042)).toBe("$0.00042");
    expect(formatCost(0.0123)).toBe("$0.01");
    expect(formatCost(1.5)).toBe("$1.50");
  });
});

describe("isNearBottom", () => {
  it("follows within 60px of the end and stops beyond", () => {
    expect(isNearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 540 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 539 })).toBe(false);
  });
});

describe("splitBlocks", () => {
  it("cuts at blank lines, but not inside a code fence or before an indented line", () => {
    const markdown = [
      "First paragraph.",
      "",
      "```py",
      "a = 1",
      "",
      "b = 2",
      "```",
      "",
      "1. Item",
      "",
      "   More about it",
      "",
      "Last.",
    ].join("\n");
    expect(splitBlocks(markdown)).toEqual([
      "First paragraph.",
      "```py\na = 1\n\nb = 2\n```",
      "1. Item\n\n   More about it",
      "Last.",
    ]);
  });

  it("keeps an unclosed fence in the last block", () => {
    expect(splitBlocks("Text\n\n```\ncode\n\nmore")).toEqual(["Text", "```\ncode\n\nmore"]);
    expect(endsInOpenFence("Text\n\n```\ncode\n\nmore")).toBe(true);
    expect(endsInOpenFence("```\ncode\n```")).toBe(false);
  });
});
