// SPDX-License-Identifier: MPL-2.0

import { ModelContext, offerTools, toContent, windowModelContext } from "./WebMcp";
import { AgentTool } from "./tools";

type Registered = Parameters<ModelContext["registerTool"]>[0];

function setup(ask: () => Promise<boolean>) {
  const registered = new Map<string, Registered>();
  const modelContext: ModelContext = {
    registerTool: async (tool) => {
      registered.set(tool.name, tool);
    },
  };
  const read: AgentTool = {
    name: "read",
    description: "Reads",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => "data",
  };
  const change: AgentTool = {
    ...read,
    name: "change",
    run: vi.fn(async () => "changed"),
    confirm: () => ({ summary: "Change it" }),
  };
  offerTools(modelContext, [read, change], ask, new AbortController().signal);
  const call = async (name: string) =>
    await registered.get(name)!.execute({}, { signal: new AbortController().signal });
  return { registered, change, call };
}

describe("offerTools", () => {
  it("marks tools that change something, and runs read-only ones without asking", async () => {
    const ask = vi.fn(async () => true);
    const { registered, call } = setup(ask);
    expect(registered.get("read")!.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
      consequentialHint: false,
    });
    expect(registered.get("change")!.annotations.consequentialHint).toBe(true);
    await expect(call("read")).resolves.toEqual(toContent("data"));
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks before every change and does nothing when declined", async () => {
    const answers = [false, true];
    const { change, call } = setup(async () => answers.shift()!);
    await expect(call("change")).resolves.toEqual(
      toContent("The user declined this change. Don't try it again; ask what they want instead."),
    );
    expect(change.run).not.toHaveBeenCalled();
    await expect(call("change")).resolves.toEqual(toContent("changed"));
  });

  it("asks for changes made at the same time one after another", async () => {
    let open = 0;
    let most = 0;
    const { change, call } = setup(async () => {
      most = Math.max(most, ++open);
      await Promise.resolve();
      open--;
      return true;
    });
    await Promise.all([call("change"), call("change")]);
    expect(most).toBe(1);
    expect(change.run).toHaveBeenCalledTimes(2);
  });
});

describe("bad input", () => {
  it("comes back as an error the agent can read", async () => {
    const results: unknown[] = [];
    const modelContext: ModelContext = {
      registerTool: async (tool) => {
        results.push(await tool.execute({}, { signal: new AbortController().signal }));
      },
    };
    const strict: AgentTool = {
      name: "strict",
      description: "Needs input",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => "ok",
      confirm: () => {
        throw new Error("type must be a non-empty string");
      },
    };
    offerTools(modelContext, [strict], async () => true, new AbortController().signal);
    await vi.waitFor(() => {
      expect(results).toEqual([
        { ...toContent("Error: type must be a non-empty string"), isError: true },
      ]);
    });
  });
});

describe("toContent", () => {
  it("sends a screenshot as an image part", () => {
    expect(toContent({ text: "Panel", image: "data:image/jpeg;base64,AAAA" })).toEqual({
      content: [
        { type: "text", text: "Panel" },
        { type: "image", data: "AAAA", mimeType: "image/jpeg" },
      ],
    });
  });
});

describe("windowModelContext", () => {
  it("lists and calls the tools on the target until they are withdrawn", async () => {
    const target: Record<string, unknown> = {};
    const registered = new AbortController();
    const read: AgentTool = {
      name: "read",
      description: "Reads. Then more detail.",
      inputSchema: {
        type: "object",
        properties: { time_s: { type: "number" } },
        required: ["time_s"],
        additionalProperties: false,
      },
      run: async () => "data",
    };
    offerTools(windowModelContext(target), [read], async () => true, registered.signal);
    await Promise.resolve();
    const api = target.digitalisTools as {
      list: (name?: string) => unknown;
      call: (name: string, input?: Record<string, unknown>) => Promise<unknown>;
      callText: (name: string, input?: Record<string, unknown>) => Promise<string>;
    };
    expect(api.list()).toEqual([
      {
        name: "read",
        summary: "Reads.",
        params: ["time_s"],
        required: ["time_s"],
        asksUser: false,
      },
    ]);
    expect(api.list("read")).toMatchObject({
      description: read.description,
      inputSchema: read.inputSchema,
    });
    await expect(api.call("read")).resolves.toEqual(toContent("data"));
    await expect(api.callText("read")).resolves.toBe("data");
    registered.abort();
    expect(api.list()).toEqual([]);
    await expect(api.call("read")).rejects.toThrow("No tool named read");
  });
});
