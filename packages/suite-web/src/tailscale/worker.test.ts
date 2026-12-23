// SPDX-License-Identifier: MPL-2.0

import { gzipSync } from "node:zlib";

import { openProfile } from "./profile";
import { attachStream } from "./stream";
import type { SessionStatus } from "./worker";

vi.mock("@ai-ecoverse/wasm-tailscale/wasm_exec.js", () => ({}));
vi.mock("./stream", () => ({ attachStream: vi.fn() }));
vi.mock("./profile", () => ({
  openProfile: vi.fn(async () => ({
    flush: async () => {},
    close: () => {},
    storage: {},
    userName: () => "jane@example.com",
  })),
}));

afterEach(() => {
  vi.resetModules();
});

it("retries startup after the browser profile could not be opened", async () => {
  vi.stubGlobal("self", {
    name: "lichtblick-tailscale",
    location: new URL("https://example.org/worker.js"),
    close: vi.fn(),
  });
  // Stop startup right after the profile opens; only the retry path matters here.
  vi.stubGlobal("fetch", async () => new Response(undefined, { status: 404 }));
  vi.mocked(openProfile).mockRejectedValueOnce(new Error("blocked"));
  const tab = new MessageChannel();
  try {
    await import("./worker");
    const updates: SessionStatus[] = [];
    tab.port2.onmessage = (event: MessageEvent<SessionStatus>) => {
      updates.push(event.data);
    };
    (self as unknown as SharedWorkerGlobalScope).onconnect!({
      ports: [tab.port1],
    } as unknown as MessageEvent);
    tab.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(updates.at(-1)?.error).toBe("tailscaleStorageError");
    });
    tab.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(openProfile).toHaveBeenCalledTimes(2);
    });
    expect(updates.some((update, i) => i > 0 && update.error == undefined)).toBe(true);
  } finally {
    tab.port1.close();
    tab.port2.close();
    vi.unstubAllGlobals();
  }
});

function stubRuntime(name = "lichtblick-tailscale") {
  const scope = {
    name,
    location: new URL("https://example.org/worker.js"),
    onconnect: vi.fn(),
    close: vi.fn(),
  };
  const run =
    vi.fn<
      (callbacks: { notifyNetMap(json: string): void; notifyState(state: string): void }) => void
    >();
  const status = vi.fn(() =>
    JSON.stringify({
      peers: [
        { name: "device", dnsName: "device.example.", addresses: [], online: false },
        { name: "Example workshop", addresses: ["192.0.2.1"], online: true },
        { name: "No address" },
      ],
    }),
  );
  vi.stubGlobal("self", scope);
  vi.stubGlobal("TAILSCALE_WASM_ASSET", "client.gz");
  vi.stubGlobal(
    "Go",
    class {
      public run = async () => {};
    },
  );
  vi.stubGlobal("newIPN", () => ({ run, status }));
  // A valid empty WebAssembly module exercises decompression and instantiation.
  vi.stubGlobal(
    "fetch",
    async () => new Response(gzipSync(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0))),
  );
  return { scope, run };
}

it("releases only the closing tab's live streams and retires the node after the last tab", async () => {
  const { scope, run } = stubRuntime();
  const first = new MessageChannel();
  const second = new MessageChannel();
  const streamA = new MessageChannel();
  const streamB = new MessageChannel();
  try {
    await import("./worker");
    for (const channel of [first, second]) {
      scope.onconnect({ ports: [channel.port1] });
      channel.port2.postMessage("start");
    }
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    const updates: SessionStatus[] = [];
    first.port2.onmessage = (event: MessageEvent<SessionStatus>) => {
      updates.push(event.data);
    };
    const callbacks = run.mock.calls[0]![0];
    callbacks.notifyNetMap(
      JSON.stringify({
        peers: [
          { name: "device.example.", addresses: [], online: true },
          { name: "", addresses: ["example"], online: false },
          { name: "unknown.example.", addresses: [] },
        ],
      })!,
    );
    await vi.waitFor(() => {
      expect(updates.at(-1)?.peers).toEqual([
        { name: "device.example", online: true },
        { name: "example", online: false },
        { name: "unknown.example", online: undefined },
      ]);
    });
    callbacks.notifyState("Running");
    await vi.waitFor(() => {
      expect(updates.at(-1)?.state).toBe("Running");
    });
    first.port2.postMessage("refreshPeers");
    await vi.waitFor(() => {
      expect(updates.at(-1)?.peers).toEqual([
        { name: "device.example", online: false },
        { name: "192.0.2.1", label: "Example workshop", online: true },
      ]);
    });
    first.port2.postMessage({ port: streamA.port2 }, [streamA.port2]);
    second.port2.postMessage({ port: streamB.port2 }, [streamB.port2]);
    await vi.waitFor(() => {
      expect(attachStream).toHaveBeenCalledTimes(2);
    });
    const [a, b] = vi.mocked(attachStream).mock.calls.map((call) => call[2].signal);
    first.port2.postMessage("release");
    await vi.waitFor(() => {
      expect(a?.aborted).toBe(true);
    });
    expect(b?.aborted).toBe(false);
    expect(scope.close).not.toHaveBeenCalled();
    second.port2.close();
    await vi.waitFor(() => {
      expect(scope.close).toHaveBeenCalled();
    });
    expect(b?.aborted).toBe(true);
  } finally {
    for (const channel of [first, second, streamA, streamB]) {
      channel.port1.close();
      channel.port2.close();
    }
    for (const [, port] of vi.mocked(attachStream).mock.calls) {
      port.close();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("reports the Tailscale user while signed in, and none once a new sign-in is needed", async () => {
  const { scope, run } = stubRuntime();
  vi.stubGlobal("newIPN", () => ({ run, login: vi.fn() }));
  const tab = new MessageChannel();
  try {
    await import("./worker");
    const updates: SessionStatus[] = [];
    tab.port2.onmessage = (event: MessageEvent<SessionStatus>) => {
      updates.push(event.data);
    };
    scope.onconnect({ ports: [tab.port1] });
    tab.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    const callbacks = run.mock.calls[0]![0];
    for (const [state, user] of [
      ["NeedsMachineAuth", "jane@example.com"],
      ["Running", "jane@example.com"],
      ["NeedsLogin", undefined],
    ] as const) {
      callbacks.notifyState(state);
      await vi.waitFor(() => {
        expect(updates.at(-1)).toMatchObject({ state, user });
      });
    }
  } finally {
    tab.port1.close();
    tab.port2.close();
    vi.unstubAllGlobals();
  }
});

it("lets Retry recover from a failed identity write while another tab stays connected", async () => {
  const { scope, run } = stubRuntime();
  const flush = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("quota"));
  flush.mockResolvedValue();
  vi.mocked(openProfile).mockResolvedValueOnce({
    flush,
    close: () => {},
    clear: async () => {},
    userName: () => undefined,
    storage: { getState: () => "", setState: () => {} },
  });
  const kept = new MessageChannel();
  const retry = new MessageChannel();
  try {
    await import("./worker");
    const updates: SessionStatus[] = [];
    kept.port2.onmessage = (event: MessageEvent<SessionStatus>) => {
      updates.push(event.data);
    };
    scope.onconnect({ ports: [kept.port1] });
    kept.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    run.mock.calls[0]![0].notifyState("Running");
    await vi.waitFor(() => {
      expect(updates.at(-1)?.error).toBe("tailscaleStorageError");
    });
    scope.onconnect({ ports: [retry.port1] });
    retry.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(updates.at(-1)).toMatchObject({ state: "Running", error: undefined });
    });
    expect(run).toHaveBeenCalledOnce();
  } finally {
    for (const channel of [kept, retry]) {
      channel.port1.close();
      channel.port2.close();
    }
    vi.unstubAllGlobals();
  }
});

it("lets Retry boot a fresh node after the node failed", async () => {
  const { scope, run } = stubRuntime();
  const tab = new MessageChannel();
  try {
    await import("./worker");
    const updates: SessionStatus[] = [];
    tab.port2.onmessage = (event: MessageEvent<SessionStatus>) => {
      updates.push(event.data);
    };
    scope.onconnect({ ports: [tab.port1] });
    tab.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    const failed = run.mock.calls[0]![0] as unknown as { notifyPanicRecover(): void };
    failed.notifyPanicRecover();
    await vi.waitFor(() => {
      expect(updates.at(-1)?.error).toBe("tailscaleFailed");
    });
    tab.port2.postMessage("start");
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledTimes(2);
    });
    expect(updates.at(-1)?.error).toBeUndefined();
    // The replaced node is muted; only the fresh one reports.
    failed.notifyPanicRecover();
    run.mock.calls[1]![0].notifyState("Running");
    await vi.waitFor(() => {
      expect(updates.at(-1)).toMatchObject({ state: "Running", error: undefined });
    });
    expect(updates.filter((update) => update.error === "tailscaleFailed")).toHaveLength(1);
  } finally {
    tab.port1.close();
    tab.port2.close();
    vi.unstubAllGlobals();
  }
});

describe("with a Headscale server", () => {
  const server = "https://headscale.example.com";
  const keyUrl = `${server}/key?v=9999`;

  /** Starts a worker for the server; `key` answers its key request. */
  async function startWorker(key: (init: RequestInit) => Promise<Response>) {
    const { scope, run } = stubRuntime(`lichtblick-tailscale ${server}`);
    const newIPN = vi.fn(() => ({ run, login: vi.fn() }));
    vi.stubGlobal("newIPN", newIPN);
    const wasm = fetch;
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) =>
      String(url) === keyUrl ? await key(init) : await wasm(url),
    );
    const tab = new MessageChannel();
    onTestFinished(() => {
      tab.port1.close();
      tab.port2.close();
      vi.unstubAllGlobals();
    });
    await import("./worker");
    const updates: SessionStatus[] = [];
    tab.port2.onmessage = (event: MessageEvent<SessionStatus>) => {
      updates.push(event.data);
    };
    scope.onconnect({ ports: [tab.port1] });
    tab.port2.postMessage("start");
    return { run, newIPN, updates, port: tab.port2 };
  }
  const goodKey = async () => Response.json({ publicKey: "mkey:00" });

  it("starts the node on that server with its own identity", async () => {
    vi.mocked(openProfile).mockClear();
    const { run, newIPN, updates } = await startWorker(goodKey);
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    expect(openProfile).toHaveBeenCalledExactlyOnceWith(server);
    expect(newIPN).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ controlURL: server }));
    const callbacks = run.mock.calls[0]![0] as unknown as { notifyBrowseToURL(url: string): void };
    callbacks.notifyBrowseToURL(`${server}/register/example`);
    await vi.waitFor(() => {
      expect(updates.at(-1)?.login).toBe(`${server}/register/example`);
    });
    callbacks.notifyBrowseToURL("https://login.tailscale.com/a/example");
    await vi.waitFor(() => {
      expect(updates.at(-1)?.error).toBe("tailscaleServerLoginOrigin");
    });
  });

  it.each<[string, (init: RequestInit) => Promise<Response>, SessionStatus["error"]]>([
    [
      "can't be reached",
      async () => {
        throw new TypeError("Failed to fetch");
      },
      "tailscaleServerUnreachable",
    ],
    [
      "sends no CORS header",
      async ({ mode }) => {
        if (mode !== "no-cors") {
          throw new TypeError("Failed to fetch");
        }
        return new Response();
      },
      "tailscaleServerCors",
    ],
    ["is no Headscale", async () => new Response("<html>"), "tailscaleServerInvalid"],
  ])("explains a server that %s, and Retry checks again", async (_name, answer, error) => {
    let broken = true;
    const { run, updates, port } = await startWorker(
      async (init) => await (broken ? answer(init) : goodKey()),
    );
    await vi.waitFor(() => {
      expect(updates.at(-1)?.error).toBe(error);
    });
    expect(run).not.toHaveBeenCalled();
    broken = false;
    port.postMessage("start");
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    expect(updates.at(-1)?.error).toBeUndefined();
  });

  it("reports a server that never completes the connection", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { run, updates } = await startWorker(goodKey);
    await vi.waitFor(() => {
      expect(run).toHaveBeenCalledOnce();
    });
    run.mock.calls[0]![0].notifyState("Starting");
    vi.advanceTimersByTime(20000);
    await vi.waitFor(() => {
      expect(updates.at(-1)?.error).toBe("tailscaleServerNoAnswer");
    });
    run.mock.calls[0]![0].notifyState("Running");
    await vi.waitFor(() => {
      expect(updates.at(-1)).toMatchObject({ state: "Running", error: undefined });
    });
  });
});
