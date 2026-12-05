// SPDX-License-Identifier: MPL-2.0

import {
  contextLimitIn,
  estimateTokens,
  isContextOverflow,
  keepFrom,
  summaryBlock,
  usableContext,
} from "./compaction";
import { ChatMessage } from "./openrouter";

describe("isContextOverflow", () => {
  it.each([
    "This endpoint's maximum context length is 131072 tokens. However, you requested about 140000 tokens.",
    "This model's maximum context length is 32768 tokens.",
    "the request exceeds the available context size, try increasing it",
    "Trying to keep the first 5000 tokens when context the overflows. However, the model is loaded with context length of only 4096 tokens",
    "prompt is too long: 210000 tokens > 200000 maximum",
    "context_length_exceeded",
  ])("knows %s", (message) => {
    expect(isContextOverflow(message)).toBe(true);
  });

  it("leaves other errors alone", () => {
    expect(isContextOverflow("Rate limit reached")).toBe(false);
    expect(isContextOverflow("No endpoints found that support tool use")).toBe(false);
  });
});

describe("contextLimitIn", () => {
  it("reads the limit an error names", () => {
    expect(contextLimitIn("This model's maximum context length is 32,768 tokens.")).toBe(32768);
    expect(contextLimitIn("loaded with context length of only 4096 tokens")).toBe(4096);
    expect(contextLimitIn("the request exceeds the available context size")).toBeUndefined();
  });
});

describe("usableContext", () => {
  it("leaves room for the answer, at most a quarter of the context", () => {
    expect(usableContext(200_000, 16_384)).toBe(200_000 - 16_384);
    expect(usableContext(32_768, 16_384)).toBe(32_768 * 0.75);
  });
});

describe("estimateTokens", () => {
  it("counts an image by what it costs, not by its data URL", () => {
    const url = `data:image/png;base64,${"A".repeat(300_000)}`;
    const tokens = estimateTokens({
      messages: [{ content: [{ image_url: { url } }] }],
    });
    expect(tokens).toBeGreaterThan(1000);
    expect(tokens).toBeLessThan(2000);
  });
});

describe("keepFrom", () => {
  const round = (id: string): ChatMessage[] => [
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id, type: "function", function: { name: "t", arguments: "{}" } }],
    },
    { role: "tool", tool_call_id: id, content: "r" },
  ];

  it("keeps the current answer's latest rounds", () => {
    const history: ChatMessage[] = [
      ...round("old"),
      { role: "user", content: "q" },
      ...round("a"),
      ...round("b"),
      ...round("c"),
    ];
    expect(keepFrom(history, 2)).toBe(history[5]);
    expect(keepFrom(history, 3)).toBeUndefined();
  });
});

describe("summaryBlock", () => {
  it("lists the questions it covers word for word, after the summary", () => {
    const history: ChatMessage[] = [
      { role: "user", content: "How fast does it go?" },
      { role: "assistant", content: "2 m/s" },
      { role: "user", content: "Plot it" },
      { role: "assistant", content: "Done" },
      { role: "user", content: "And now?" },
    ];
    const block = summaryBlock({ text: "Speed peaks at 2 m/s.", upTo: 4 }, history);
    expect(block).toContain("Speed peaks at 2 m/s.");
    expect(block).toContain("- How fast does it go?\n- Plot it");
    expect(block).not.toContain("And now?");
  });
});
