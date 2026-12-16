/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { parseDomRequest, runDomRequest } from "./DomAgentBridge";
import WebMcp, { BrowserAgentApi, offerTools, windowModelContext } from "./WebMcp";
import { AgentTool } from "./tools";

const read: AgentTool = {
  name: "read",
  description: "Reads a time. More detail.",
  inputSchema: {
    type: "object",
    properties: { time_s: { type: "number" } },
    required: ["time_s"],
    additionalProperties: false,
  },
  run: async ({ time_s }) => `value at ${String(time_s)}`,
};
const long: AgentTool = {
  name: "long",
  description: "Long.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  run: async () => "x".repeat(10_000),
};
const shot: AgentTool = {
  ...long,
  name: "shot",
  run: async () => ({ text: "A screenshot.", image: "data:image/png;base64,AAAA" }),
};
const change: AgentTool = {
  ...long,
  name: "change",
  run: async () => "changed",
  confirm: () => ({ summary: "Change it" }),
};
const mockTools = [read, long, shot, change];
vi.mock("./useAgentTools", () => ({ useAgentTools: () => mockTools }));

function setup(): BrowserAgentApi {
  const target: Record<string, unknown> = {};
  offerTools(
    windowModelContext(target, {
      status: () => ({ waitingForApproval: null, changesAllowedWithoutAskingUntil: null }),
      help: () => "help text",
    }),
    mockTools,
    async () => true,
    new AbortController().signal,
  );
  return target.digitalisTools as BrowserAgentApi;
}

async function request(api: BrowserAgentApi, text: string) {
  const response = await runDomRequest(api, parseDomRequest(text));
  return { ...response, json: JSON.parse(response.text) as Record<string, unknown> };
}

describe("DOM agent bridge protocol", () => {
  it("lists the index and one tool's schema, and answers help and status", async () => {
    const api = setup();
    const { json } = await request(api, '{"id":"a","method":"list"}');
    expect(json).toMatchObject({ id: "a", status: "done", results: [{ index: 0, ok: true }] });
    expect((json.results as { data: unknown[] }[])[0]!.data).toContainEqual({
      name: "read",
      summary: "Reads a time.",
      params: ["time_s"],
      required: ["time_s"],
      asksUser: false,
    });
    const schema = await request(api, '{"method":"list","name":"read"}');
    expect(schema.json.results).toEqual([
      expect.objectContaining({
        ok: true,
        data: expect.objectContaining({ inputSchema: read.inputSchema }),
      }),
    ]);
    expect((await request(api, '{"method":"help"}')).json.results).toEqual([
      { index: 0, ok: true, data: "help text" },
    ]);
    expect((await request(api, '{"method":"status"}')).json.results).toEqual([
      {
        index: 0,
        ok: true,
        data: { waitingForApproval: null, changesAllowedWithoutAskingUntil: null },
      },
    ]);
  });

  it("calls a tool and runs a batch in order past a failure", async () => {
    const api = setup();
    const { json } = await request(api, '{"method":"call","name":"read","input":{"time_s":2}}');
    expect(json).toMatchObject({
      status: "done",
      results: [{ index: 0, ok: true, data: "value at 2" }],
    });
    expect(typeof json.id).toBe("string");
    expect(typeof json.durationMs).toBe("number");

    const batch = await request(
      api,
      '{"method":"batch","commands":[{"name":"read","input":{"time_s":1}},{"name":"nope"},{"name":"read","input":{"time_s":3}}]}',
    );
    expect(batch.json).toMatchObject({
      status: "error",
      results: [
        { index: 0, ok: true, data: "value at 1" },
        { index: 1, ok: false, error: { code: "unknown_tool" } },
        { index: 2, ok: true, data: "value at 3" },
      ],
    });
    const stopped = await request(
      api,
      '{"method":"batch","stopOnError":true,"commands":[{"name":"nope"},{"name":"long"}]}',
    );
    expect(stopped.json.results).toHaveLength(1);
  });

  it("explains malformed JSON, unknown tools and methods, and a misnamed parameter", async () => {
    const api = setup();
    const malformed = await request(api, "{method:list");
    expect(malformed.json).toMatchObject({
      status: "error",
      results: [{ ok: false, error: { code: "invalid_json" } }],
    });
    expect(typeof malformed.json.id).toBe("string");
    expect((await request(api, '{"method":"call","name":"raed"}')).json.results).toEqual([
      {
        index: 0,
        ok: false,
        error: {
          code: "unknown_tool",
          message: 'No tool named raed; {"method":"list"} names them.',
        },
      },
    ]);
    expect((await request(api, '{"method":"list","name":"raed"}')).json.results).toMatchObject([
      { ok: false, error: { code: "unknown_tool" } },
    ]);
    expect((await request(api, '{"method":"eval"}')).json.results).toMatchObject([
      { ok: false, error: { code: "unknown_method" } },
    ]);
    expect(
      (await request(api, '{"method":"call","name":"read","input":{"time":1}}')).json.results,
    ).toEqual([
      {
        index: 0,
        ok: false,
        error: {
          code: "tool_error",
          message: "Missing time_s. read takes: time_s (required); you sent: time.",
        },
      },
    ]);
  });

  it("cuts long text and shows images apart from the JSON", async () => {
    const api = setup();
    const cut = await request(api, '{"method":"call","name":"long"}');
    expect(cut.text.length).toBeLessThan(8500);
    expect(cut.text).toContain("cut at 8000 of 10000 chars");
    const narrow = await request(api, '{"method":"call","name":"long","maxChars":10}');
    expect(narrow.text).toContain("cut at 10 of 10000 chars");
    // Anything but a positive count falls back to the default
    for (const maxChars of ['"10"', "0", "-5"]) {
      const fallback = await request(api, `{"method":"call","name":"long","maxChars":${maxChars}}`);
      expect(fallback.text).toContain("cut at 8000 of 10000 chars");
    }

    const image = await request(api, '{"method":"call","name":"shot"}');
    expect(image.text).not.toContain("AAAA");
    expect(image.json.results).toEqual([
      { index: 0, ok: true, data: "A screenshot.", image: "#digitalis-agent-image-0" },
    ]);
    expect(image.images).toEqual([
      { id: "digitalis-agent-image-0", src: "data:image/png;base64,AAAA" },
    ]);
  });
});

describe("DomAgentBridge", () => {
  it("moves through running, awaiting_approval and done, one request at a time", async () => {
    render(<WebMcp />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Digitalis Agent Tools" }));
    const textarea = screen.getByRole("textbox", { name: "Agent request" });
    const execute = screen.getByRole("button", { name: "Execute agent request" });
    const response = screen.getByLabelText("Agent response");
    expect(response.dataset.status).toBe("idle");

    fireEvent.change(textarea, {
      target: { value: '{"id":"c1","method":"call","name":"change"}' },
    });
    fireEvent.click(execute);
    expect(response.dataset.requestId).toBe("c1");
    expect(response.dataset.status).toBe("running");
    expect((execute as HTMLButtonElement).disabled).toBe(true);
    await screen.findByRole("dialog");
    await waitFor(() => {
      expect(response.dataset.status).toBe("awaiting_approval");
    });
    fireEvent.click(screen.getByRole("button", { name: /allow/i }));
    await waitFor(() => {
      expect(response.dataset.status).toBe("done");
    });
    expect(JSON.parse(response.textContent)).toMatchObject({
      id: "c1",
      results: [{ ok: true, data: "changed" }],
    });

    // Again without reopening, by Ctrl+Enter; a fresh id when none is given
    fireEvent.change(textarea, { target: { value: '{"method":"call","name":"shot"}' } });
    await act(async () => {
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    });
    await waitFor(() => {
      expect(response.dataset.status).toBe("done");
    });
    expect(response.dataset.requestId).not.toBe("c1");
    expect(document.getElementById("digitalis-agent-image-0")?.getAttribute("src")).toBe(
      "data:image/png;base64,AAAA",
    );
  });
});
