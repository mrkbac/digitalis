// SPDX-License-Identifier: MPL-2.0

/** @vitest-environment jsdom */

import { PlayerState } from "@digitalis/suite-base/players/types";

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
      const { player, states } = await openFor(FIRST_CONNECT_TIMEOUT_MS + 1);

      expect(PendingWebTransport.instances[0]!.close).toHaveBeenCalled();
      const tip = states.at(-1)?.alerts?.[0]?.tip;
      expect(tip).toContain("https://192.0.2.10:8766/ ");
      expect(tip).toContain("renews its certificate");
      player.close();
      consoleError.mockRestore(); // the player logs the alert
    },
  );
});
