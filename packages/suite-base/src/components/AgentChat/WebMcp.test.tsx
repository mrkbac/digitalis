/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";

import WebMcp, {
  CALL_TEXT_MAX_CHARS,
  ModelContext,
  offerTools,
  REREGISTER_WAIT_MS,
  toContent,
  windowModelContext,
} from "./WebMcp";
import { AgentTool } from "./tools";

const changeTool: AgentTool = {
  name: "change",
  description: "Changes the layout.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  run: async () => "changed",
  confirm: () => ({ summary: "Change it" }),
};
const scriptTool: AgentTool = {
  ...changeTool,
  name: "script",
  run: async () => "scripted",
  confirm: () => ({ summary: "Run code", ask: true }),
};
// One array for every render: the component re-offers its tools when the list changes.
const mockTools = [changeTool, scriptTool];
vi.mock("./useAgentTools", () => ({ useAgentTools: () => mockTools }));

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
      description: "Reads, e.g. data. Then more detail.",
      inputSchema: {
        type: "object",
        properties: { time_s: { type: "number" } },
        required: ["time_s"],
        additionalProperties: false,
      },
      run: async () => "data",
    };
    const stubs = {
      status: () => ({ waitingForApproval: null, changesAllowedWithoutAskingUntil: null }),
      help: () => "help",
    };
    offerTools(windowModelContext(target, stubs), [read], async () => true, registered.signal);
    await Promise.resolve();
    const api = target.digitalisTools as {
      list: (name?: string) => unknown;
      call: (name: string, input?: Record<string, unknown>) => Promise<unknown>;
      callText: (
        name: string,
        input?: Record<string, unknown>,
        maxChars?: number,
      ) => Promise<string>;
    };
    expect(api.list()).toEqual([
      {
        name: "read",
        summary: "Reads, e.g. data.",
        params: ["time_s"],
        required: ["time_s"],
        asksUser: false,
      },
    ]);
    expect(api.list("read")).toMatchObject({
      description: read.description,
      inputSchema: read.inputSchema,
    });
    await expect(api.call("read", { time_s: 1 })).resolves.toEqual(toContent("data"));
    await expect(api.callText("read", { time_s: 1 })).resolves.toBe("data");
    await expect(api.callText("read", { time_s: 1 }, 2)).resolves.toMatch(
      /^da\n…\(cut at 2 of 4 chars/,
    );
    // A misnamed parameter: the error names what the tool takes and what was sent.
    await expect(api.callText("read", { time: 1 }, 1000)).resolves.toBe(
      "Error: Missing time_s. read takes: time_s (required); you sent: time.",
    );
    // A misspelled name fails at once while tools are offered.
    await expect(api.call("raed")).rejects.toThrow("No tool named raed");
    registered.abort();
    expect(api.list()).toEqual([]);
  });

  it("gives up waiting for withdrawn tools after REREGISTER_WAIT_MS", async () => {
    const target: Record<string, unknown> = {};
    windowModelContext(target, {
      status: () => ({ waitingForApproval: null, changesAllowedWithoutAskingUntil: null }),
      help: () => "help",
    });
    const api = target.digitalisTools as { call: (name: string) => Promise<unknown> };
    vi.useFakeTimers();
    try {
      const gone = api.call("read").catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(REREGISTER_WAIT_MS);
      expect(String(await gone)).toContain("No tool named read");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps working across a re-offer, also through a reference taken before it", async () => {
    const target: Record<string, unknown> = {};
    const stubs = {
      status: () => ({ waitingForApproval: null, changesAllowedWithoutAskingUntil: null }),
      help: () => "help",
    };
    const read: AgentTool = {
      name: "read",
      description: "Reads.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => "data",
    };
    const first = new AbortController();
    offerTools(windowModelContext(target, stubs), [read], async () => true, first.signal);
    const held = target.digitalisTools as { callText: (name: string) => Promise<string> };
    // The source switched: the tools go and come back a moment later (e.g. on a remount).
    first.abort();
    const pending = held.callText("read");
    await new Promise((resolve) => setTimeout(resolve, 60));
    // Replaced meanwhile (e.g. by a page script): offering the tools again puts it back.
    target.digitalisTools = undefined;
    offerTools(
      windowModelContext(target, { ...stubs, help: () => "new help" }),
      [read],
      async () => true,
      new AbortController().signal,
    );
    await expect(pending).resolves.toBe("data");
    expect(target.digitalisTools).toBe(held);
    await expect(held.callText("read")).resolves.toBe("data");
    expect((held as unknown as { help: () => string }).help()).toBe("new help");
  });
});

describe("WebMcp trust window", () => {
  type Api = { callText: (name: string) => Promise<string> };
  const api = () => (window as unknown as { digitalisTools: Api }).digitalisTools;

  /** Starts a call and answers its dialog: tick "don't ask again" or not, then allow or deny. */
  async function answer(name: string, { tick, allow }: { tick: boolean; allow: boolean }) {
    let result!: Promise<string>;
    await act(async () => {
      result = api().callText(name);
    });
    await screen.findByRole("dialog");
    if (tick) {
      fireEvent.click(screen.getByRole("checkbox"));
    }
    fireEvent.click(screen.getByRole("button", { name: allow ? /allow/i : /cancel/i }));
    return await result;
  }

  /** Runs a call that must not ask. */
  async function runWithoutDialog(name: string) {
    let result!: string;
    await act(async () => {
      result = await api().callText(name);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    return result;
  }

  it("lets layout changes through after tick and Allow, but code still asks", async () => {
    render(<WebMcp />);
    expect(await answer("change", { tick: true, allow: true })).toBe("changed");
    expect(await runWithoutDialog("change")).toBe("changed");
    // Inside the window, an `ask: true` request shows the dialog, and has no checkbox.
    let result!: Promise<string>;
    await act(async () => {
      result = api().callText("script");
    });
    await screen.findByRole("dialog");
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /allow/i }));
    expect(await result).toBe("scripted");
  });

  it("reports the waiting approval and the trust window in status()", async () => {
    render(<WebMcp />);
    const status = () =>
      (
        window as unknown as { digitalisTools: { status: () => Record<string, unknown> } }
      ).digitalisTools.status();
    const { help } = (window as unknown as { digitalisTools: { help: () => string } })
      .digitalisTools;
    expect(help()).toContain(`cut at ${CALL_TEXT_MAX_CHARS} characters`);
    expect(status()).toMatchObject({
      waitingForApproval: null,
      changesAllowedWithoutAskingUntil: null,
    });
    let result!: Promise<string>;
    await act(async () => {
      result = api().callText("change");
    });
    await screen.findByRole("dialog");
    expect(status().waitingForApproval).toBe("Change it");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /allow/i }));
    await result;
    expect(status().waitingForApproval).toBeNull();
    expect(status().changesAllowedWithoutAskingUntil).toEqual(expect.any(String));
  });

  it("grants nothing on tick and Deny", async () => {
    render(<WebMcp />);
    expect(await answer("change", { tick: true, allow: false })).toMatch(/declined/);
    expect(await answer("change", { tick: false, allow: true })).toBe("changed");
  });
});
