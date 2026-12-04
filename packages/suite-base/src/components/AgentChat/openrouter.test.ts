// SPDX-License-Identifier: MPL-2.0

import { AuthError, ChatMessage, runOpenRouter } from "./openrouter";
import { AgentTool } from "./tools";

const echo: AgentTool = {
  name: "echo",
  description: "",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  run: async (input) => `echo ${JSON.stringify(input)}`,
};

function reply(message: unknown, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message }] }), { status });
}

async function run(responses: Response[]) {
  const requests: { messages: ChatMessage[] }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    requests.push(JSON.parse(init?.body as string) as { messages: ChatMessage[] });
    return responses.shift()!;
  });
  const history: ChatMessage[][] = [];
  const stopped = await runOpenRouter({
    apiKey: "test",
    model: "test:free",
    tools: [echo],
    history: [{ role: "user", content: "hi" }],
    signal: new AbortController().signal,
    onHistory: (h) => history.push(h),
  });
  return { stopped, requests, final: history.at(-1)! };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runOpenRouter", () => {
  it("runs tool calls and sends their results back until the model answers", async () => {
    const { stopped, requests, final } = await run([
      reply({
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "a", type: "function", function: { name: "echo", arguments: '{"x":1}' } },
          { id: "b", type: "function", function: { name: "echo", arguments: "{not json" } },
        ],
      }),
      reply({ role: "assistant", content: "done" }),
    ]);
    expect(stopped).toBeUndefined();
    expect(requests).toHaveLength(2);
    const tools = requests[1]!.messages.filter((m) => m.role === "tool");
    expect(tools).toEqual([
      { role: "tool", tool_call_id: "a", content: 'echo {"x":1}' },
      expect.objectContaining({ tool_call_id: "b", content: expect.stringContaining("Error: ") }),
    ]);
    expect(final.at(-1)).toEqual({ role: "assistant", content: "done" });
  });

  it("reports a rejected key as an AuthError, so the user logs in again", async () => {
    await expect(run([new Response("{}", { status: 401 })])).rejects.toBeInstanceOf(AuthError);
  });

  it("explains the free-model rate limit", async () => {
    await expect(run([new Response("{}", { status: 429 })])).rejects.toThrow("free limit");
  });

  it("tells a busy free model apart from the user's own limit", async () => {
    const body = '{"error":{"metadata":{"raw":"x:free is temporarily rate-limited upstream."}}}';
    await expect(run([new Response(body, { status: 429 })])).rejects.toThrow(
      "busy at its provider",
    );
  });
});
