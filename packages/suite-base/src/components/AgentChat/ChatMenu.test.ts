// SPDX-License-Identifier: MPL-2.0

import { chatMarkdown } from "./ChatMenu";

describe("chatMarkdown", () => {
  it("keeps questions and answers, not tool steps", () => {
    expect(
      chatMarkdown([
        { role: "user", content: "How fast?" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "1", type: "function", function: { name: "x", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "1", content: "data" },
        { role: "user", content: [{ type: "text", text: "Screenshot" }] },
        { role: "assistant", content: "**12 m/s** at [3 s](#t=3)." },
      ]),
    ).toBe("**You:** How fast?\n\n**12 m/s** at [3 s](#t=3).");
  });
});
