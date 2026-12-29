/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

// The contract: the published embed SDK, unchanged, drives this page's side of the protocol.
// Bump the pinned SDK version to check a new release.

import { FoxgloveViewer, type ParentTransportFactory } from "@foxglove/embed";

import { createParentTransportBackend } from "@digitalis/suite-base/players/parentTransportBackend";

import { EmbedChannel, EmbedCommand, EmbedHandlers } from "./embedProtocol";

const PAGE_ORIGIN = "https://embed.example";
/** The SDK's page; not this test's own origin, so the page must lock onto it. */
const HOST_ORIGIN = "https://host.example";

function handlers(): EmbedHandlers {
  return {
    setDataSource: vi.fn(),
    selectLayout: vi.fn(),
    setSidebars: vi.fn(),
    setKeybindings: vi.fn(),
    getLayout: vi.fn(() => ({ configById: { "Map!a": {} } })),
    seek: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    playUntil: vi.fn(),
  };
}

/** A message as the page receives it (jsdom's MessageEvent takes no stand-in window as source). */
function message(data: unknown, origin: string, source: Window): MessageEvent<EmbedCommand> {
  return { data, origin, source } as MessageEvent<EmbedCommand>;
}

/** The SDK in this window, wired to a channel as if the channel ran in the SDK's iframe. */
function connect(
  options: Omit<ConstructorParameters<typeof FoxgloveViewer>[0], "parent" | "orgSlug"> = {},
) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const viewer = new FoxgloveViewer({
    parent,
    orgSlug: undefined,
    src: `${PAGE_ORIGIN}/embed`,
    ...options,
  });
  const frame = parent.querySelector("iframe")!.contentWindow!;
  // postMessage delivers in a later task, in both directions.
  const host = {
    // What the page posts to its parent arrives at the SDK as a message from the iframe.
    postMessage: (data: unknown) => {
      setTimeout(() => {
        window.dispatchEvent(
          new MessageEvent("message", { data, origin: PAGE_ORIGIN, source: frame }),
        );
      }, 0);
    },
  } as unknown as Window;
  const page = handlers();
  const channel = new EmbedChannel(host, page);
  // What the SDK posts to the iframe arrives at the page as a message from its parent.
  frame.postMessage = ((data: unknown) => {
    setTimeout(() => {
      channel.handle(message(data, HOST_ORIGIN, host));
    }, 0);
  }) as Window["postMessage"];
  const ready = new Promise<void>((resolve) => {
    viewer.addEventListener("ready", () => {
      resolve();
    });
  });
  /** Starts the page's side and waits for the handshake. */
  const start = async () => {
    channel.start();
    await ready;
  };
  return { viewer, channel, page, host, start };
}

/** Lets the messages posted so far arrive. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("EmbedChannel with the embed SDK", () => {
  it("opens with the host's initial source, layout and sidebars", async () => {
    const layout = { configById: {}, layout: "Map!a" };
    const { viewer, page, start } = connect({
      initialDataSource: { type: "remote-file", urls: ["https://example.com/example.mcap"] },
      initialLayoutParams: { storageKey: "main", opaqueLayout: layout },
      initialSidebars: { left: "open" },
    });

    await start();

    expect(viewer.getCapabilities()).toEqual({
      initialSidebars: "available",
      parentOwnedLiveTransport: "available",
    });
    expect(page.setDataSource).toHaveBeenCalledWith(
      {
        type: "remote-file",
        urls: ["https://example.com/example.mcap"],
      },
      undefined,
    );
    expect(page.selectLayout).toHaveBeenCalledWith(
      { storageKey: "main", opaqueLayout: layout },
      HOST_ORIGIN,
    );
    expect(page.setSidebars).toHaveBeenCalledWith({ left: "open" });
  });

  it("passes on playback, source and layout commands", async () => {
    const { viewer, page, start } = connect();
    await start();

    viewer.seekPlayback(5.5);
    viewer.startPlayback();
    viewer.pausePlayback();
    viewer.playUntil({ sec: 7, nsec: 0 });
    viewer.setDataSource({
      type: "live",
      protocol: "foxglove-websocket",
      url: "ws://localhost:8765",
    });
    viewer.selectLayout({ storageKey: "main", opaqueLayout: { configById: {} }, force: true });
    await settle();

    expect(page.seek).toHaveBeenCalledWith({ sec: 5, nsec: 500_000_000 });
    expect(page.play).toHaveBeenCalledTimes(1);
    expect(page.pause).toHaveBeenCalledTimes(1);
    expect(page.playUntil).toHaveBeenCalledWith({ sec: 7, nsec: 0 });
    expect(page.setDataSource).toHaveBeenCalledWith(
      {
        type: "live",
        protocol: "foxglove-websocket",
        url: "ws://localhost:8765",
      },
      undefined,
    );
    expect(page.selectLayout).toHaveBeenCalledWith(
      { storageKey: "main", opaqueLayout: { configById: {} }, force: true },
      HOST_ORIGIN,
    );
  });

  it("hands over the port of a connection the host owns", async () => {
    const transport = vi.fn<ParentTransportFactory>(({ onOpen }) => {
      onOpen("foxglove.sdk.v1");
      return { send: vi.fn(), close: vi.fn() };
    });
    const source = { type: "live", protocol: "foxglove-websocket", url: "robot://demo" } as const;
    const { viewer, page, start } = connect({ initialDataSource: { ...source, transport } });
    await start();
    viewer.setDataSource({ ...source, transport });
    await settle();

    expect(page.setDataSource).toHaveBeenCalledTimes(2);
    for (const [given, port] of vi.mocked(page.setDataSource).mock.calls) {
      expect(given).toEqual({ ...source, transport: "parent" });
      expect(port).toBeInstanceOf(MessagePort);
    }

    // The SDK answers the port the way the player expects: the newest one connects
    const port = vi.mocked(page.setDataSource).mock.lastCall![1]!;
    const socket = createParentTransportBackend(port).open(source.url, ["foxglove.sdk.v1"]);
    await new Promise<unknown>((resolve) => {
      socket.onopen = resolve;
    });
    expect(socket.protocol).toBe("foxglove.sdk.v1");
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({ url: source.url, protocols: ["foxglove.sdk.v1"] }),
    );
    viewer.destroy();
  });

  it("answers the host's layout request", async () => {
    const { viewer, start } = connect();
    await start();
    await expect(viewer.getLayout()).resolves.toEqual({ configById: { "Map!a": {} } });
  });

  it("reports errors to the host", async () => {
    const { viewer, channel, start } = connect();
    const errors: string[] = [];
    viewer.addEventListener("error", (event) => errors.push(event.detail));
    await start();

    channel.error('Files of type ".txt" are not supported');
    await settle();

    expect(errors).toEqual(['Files of type ".txt" are not supported']);
  });

  it("passes on the host's keys and calls its handlers", async () => {
    const handler = vi.fn();
    const { viewer, channel, page, start } = connect({
      keybindings: [
        { key: "s", modifiers: ["Control"], handler },
        { key: "p", command: "player.togglePlayback" },
      ],
    });
    await start();

    expect(page.setKeybindings).toHaveBeenCalledTimes(1);
    const { overrides, custom } = vi.mocked(page.setKeybindings).mock.lastCall![0];
    expect(overrides).toEqual([
      { id: "player.togglePlayback", binding: { key: "p", modifiers: undefined } },
    ]);
    channel.keybindingTriggered(custom![0]!.id);
    await settle();
    expect(handler).toHaveBeenCalledTimes(1);

    viewer.setKeybindings([]);
    await settle();
    expect(page.setKeybindings).toHaveBeenLastCalledWith({ overrides: [], custom: [] });
  });

  it("ignores messages from other windows and origins", async () => {
    const { channel, page, host, start } = connect();
    await start();

    const play = { type: "start-playback" };
    // Another origin in the parent window (e.g. after it navigated), and the right origin from
    // another window.
    channel.handle(message(play, window.location.origin, host));
    channel.handle(message(play, HOST_ORIGIN, window));
    expect(page.play).not.toHaveBeenCalled();

    channel.handle(message(play, HOST_ORIGIN, host));
    expect(page.play).toHaveBeenCalledTimes(1);
  });

  it("opens an older SDK's set-layout as a forced layout", async () => {
    const { channel, page, host, start } = connect();
    await start();

    channel.handle(message({ type: "set-layout", payload: { configById: {} } }, HOST_ORIGIN, host));

    expect(page.selectLayout).toHaveBeenCalledWith(
      { storageKey: "default", opaqueLayout: { configById: {} }, force: true },
      HOST_ORIGIN,
    );
  });
});
