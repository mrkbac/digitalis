// SPDX-License-Identifier: MPL-2.0

import { debugInfo } from "./debugInfo";

describe("debugInfo", () => {
  it("keeps tool calls and errors, and drops screenshots", () => {
    const text = debugInfo({
      server: "openrouter",
      model: "some/model",
      zdrOnly: false,
      error: "Stopped",
      history: [
        { role: "user", content: "hi" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "1", type: "function", function: { name: "get_layout", arguments: "{}" } },
          ],
        },
        { role: "tool", tool_call_id: "1", content: "Error: No layout is open" },
        {
          role: "user",
          content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }],
        },
      ],
    });
    const parsed = JSON.parse(text) as { rounds: number; error: string };
    expect(parsed).toMatchObject({ model: "some/model", error: "Stopped", rounds: 1 });
    expect(text).toContain("No layout is open");
    expect(text).toContain("[screenshot]");
    expect(text).not.toContain("base64");
  });
});
