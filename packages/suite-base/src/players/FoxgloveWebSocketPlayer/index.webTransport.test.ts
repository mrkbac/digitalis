// SPDX-License-Identifier: MPL-2.0

/** @vitest-environment jsdom */

import { PlayerPresence, PlayerState } from "@digitalis/suite-base/players/types";

import FoxgloveWebSocketPlayer, { FIRST_CONNECT_TIMEOUT_MS } from "./index";
import { CONTROL_STREAM_TIMEOUT_MS } from "./webTransportBackend";

const URL_WITH_HASH = `https://192.0.2.10:8766/#sha256=${"ab".repeat(32)}`;

/** A session that never gets past its handshake. */
class PendingWebTransport {
  public static instances: PendingWebTransport[] = [];
  public ready = new Promise<void>(() => {});
  public close = vi.fn();

  public constructor() {
    PendingWebTransport.instances.push(this);
  }
}

/** Refuses every connection, unless `accepts` */
class FakeWebSocket {
  public static instances: FakeWebSocket[] = [];
  public static accepts = false;
  public onopen?: (event: unknown) => void;
  public onclose?: (event: unknown) => void;
  public onmessage?: (event: unknown) => void;
  public close = vi.fn();
  public send = vi.fn();

  public constructor(public url: string) {
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      if (FakeWebSocket.accepts) {
        this.onopen?.({});
        this.onmessage?.({
          data: JSON.stringify({ op: "serverInfo", name: "bridge", capabilities: [] }),
        });
      } else {
        this.onclose?.({ code: 1006, reason: "", wasClean: false });
      }
    }, 1);
  }
}

function setPermissionState(state: PermissionState | undefined): void {
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: {
      query: async () => {
        if (state == undefined) {
          throw new TypeError("unknown permission name");
        }
        return { state };
      },
    },
  });
}

describe("FoxgloveWebSocketPlayer over WebTransport", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    PendingWebTransport.instances = [];
    FakeWebSocket.instances = [];
    vi.stubGlobal("Worker", undefined);
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal("WebTransport", PendingWebTransport);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (navigator as { permissions?: unknown }).permissions;
  });

  async function openFor(ms: number) {
    const states: PlayerState[] = [];
    const player = new FoxgloveWebSocketPlayer({
      url: URL_WITH_HASH,
      sourceId: "foxglove-websocket",
    });
    player.setListener(async (state) => {
      states.push(state);
    });
    await vi.advanceTimersByTimeAsync(ms);
    return { player, states };
  }

  it("keeps an attempt open while the browser may be asking for local network access", async () => {
    setPermissionState("prompt");
    const { player, states } = await openFor(FIRST_CONNECT_TIMEOUT_MS * 10);

    expect(PendingWebTransport.instances).toHaveLength(1);
    expect(PendingWebTransport.instances[0]!.close).not.toHaveBeenCalled();
    expect(states.at(-1)?.alerts ?? []).toEqual([]);
    player.close();
  });

  it("retries when an accepted session gets no control stream, even in the prompt state", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "WebTransport",
      class extends PendingWebTransport {
        public override ready = Promise.resolve();
        public incomingBidirectionalStreams = new ReadableStream();
      },
    );
    setPermissionState("prompt");
    const { player, states } = await openFor(CONTROL_STREAM_TIMEOUT_MS - 1);
    expect(PendingWebTransport.instances[0]!.close).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CONTROL_STREAM_TIMEOUT_MS / 2);
    expect(PendingWebTransport.instances[0]!.close).toHaveBeenCalled();
    expect(states.at(-1)?.alerts?.[0]?.message).toBe("Connection failed");
    expect(PendingWebTransport.instances.length).toBeGreaterThan(1);
    player.close();
    consoleError.mockRestore(); // the player logs the alert
  });

  it.each(["granted", undefined] as const)(
    "gives up a hanging attempt when nothing is asked (permission %s)",
    async (state) => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      setPermissionState(state);
      const { player, states } = await openFor(FIRST_CONNECT_TIMEOUT_MS + 10);

      expect(PendingWebTransport.instances[0]!.close).toHaveBeenCalled();
      const tip = states.at(-1)?.alerts?.[0]?.tip;
      expect(tip).toContain("https://192.0.2.10:8766/ ");
      expect(tip).toContain("renews its certificate");
      player.close();
      consoleError.mockRestore(); // the player logs the alert
    },
  );

  describe("falling back to WebSocket", () => {
    beforeEach(() => {
      FakeWebSocket.accepts = true;
      setPermissionState("granted");
    });
    afterEach(() => {
      FakeWebSocket.accepts = false;
    });

    it("uses the bridge's WebSocket when WebTransport can't connect", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const { player, states } = await openFor(FIRST_CONNECT_TIMEOUT_MS + 10);
      expect(FakeWebSocket.instances.map(({ url }) => url)).toEqual(["ws://192.0.2.10:8766"]);
      expect(states.at(-1)?.presence).toBe(PlayerPresence.PRESENT);
      expect(states.flatMap(({ alerts }) => alerts ?? [])).toEqual([]);
      // Links and the list of recent sources keep the address that was opened
      expect(states.at(-1)?.urlState?.parameters?.url).toBe(URL_WITH_HASH);

      // It worked, so a reconnect starts with it
      FakeWebSocket.instances[0]!.onclose?.({ code: 1006 });
      await vi.advanceTimersByTimeAsync(1100);
      expect(FakeWebSocket.instances).toHaveLength(2);
      expect(PendingWebTransport.instances).toHaveLength(1);
      player.close();
      consoleError.mockRestore(); // the player logs the drop
    });

    it("uses it right away in a browser without WebTransport", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.stubGlobal("WebTransport", undefined);
      const { player, states } = await openFor(10);
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(states.at(-1)?.presence).toBe(PlayerPresence.PRESENT);
      expect(states.at(-1)?.alerts ?? []).toEqual([]);
      player.close();
      consoleError.mockRestore(); // the player logs the first failure
    });

    it("explains the browser when neither works there, and keeps trying", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      FakeWebSocket.accepts = false;
      vi.stubGlobal("WebTransport", undefined);
      const { player, states } = await openFor(60_000);
      expect(FakeWebSocket.instances.length).toBeGreaterThan(3);
      expect(states.at(-1)?.alerts?.[0]?.message).toContain("does not support WebTransport");
      FakeWebSocket.accepts = true; // the bridge is up now
      await vi.advanceTimersByTimeAsync(16_000);
      expect(states.at(-1)?.presence).toBe(PlayerPresence.PRESENT);
      player.close();
      consoleError.mockRestore(); // the player logs the alert
    });
  });
});
