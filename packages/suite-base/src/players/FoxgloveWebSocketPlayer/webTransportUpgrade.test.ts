// SPDX-License-Identifier: MPL-2.0

import type { IWebSocket } from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer/protocol/protocol";
import { STABLE_CONNECTION_MS } from "@digitalis/suite-base/players/LiveConnectionBackend";

import {
  canUpgradeToWebTransport,
  DRAIN_SILENCE_MS,
  MOVE_TIMEOUT_MS,
  UpgradingSocket,
} from "./webTransportUpgrade";

class FakeSocket implements IWebSocket {
  public binaryType = "";
  public protocol = "fake";
  public onerror: IWebSocket["onerror"] = undefined;
  public onopen: IWebSocket["onopen"] = undefined;
  public onclose: IWebSocket["onclose"] = undefined;
  public onmessage: IWebSocket["onmessage"] = undefined;
  public sent: unknown[] = [];
  public close = vi.fn();
  public constructor(public url: string) {}
  public send(data: unknown): void {
    this.sent.push(data);
  }
}

const opened = vi.hoisted(() => ({ sockets: [] as unknown[] }));
vi.mock("./webTransportBackend", () => ({
  // `new` on a function that returns an object gives that object
  WebTransportSocket: vi.fn(function (url: string) {
    const socket = new FakeSocket(url);
    opened.sockets.push(socket);
    return socket;
  }),
}));

const HASH = "ab".repeat(32);
const MOVED = JSON.stringify({ op: "connectionMoved" });
const ADVERTISE = JSON.stringify({ op: "advertise", channels: [] });

const serverInfo = (metadata?: Record<string, string>, sessionId = "session") =>
  JSON.stringify({ op: "serverInfo", name: "bridge", capabilities: [], metadata, sessionId });
const OFFER = serverInfo({ "webtransport.port": "8766", "webtransport.sha256": HASH });
const TOKEN = serverInfo({ "webtransport.token": "secret" });

const frame = (opcode: number, value: number) => new Uint8Array([opcode, value]).buffer;
const data = (value: number) => frame(1, value);
const time = (value: number) => new Uint8Array([2, value, 0, 0, 0, 0, 0, 0, 0]).buffer;

let nextHost = 1;

function setup() {
  opened.sockets = [];
  const url = `ws://192.0.2.${nextHost++}:8766`;
  const ws = new FakeSocket(url);
  const socket = new UpgradingSocket(url, ws);
  const received: unknown[] = [];
  const onclose = vi.fn();
  const onerror = vi.fn();
  socket.onmessage = (event) => {
    received.push(event.data instanceof ArrayBuffer ? [...new Uint8Array(event.data)] : event.data);
  };
  socket.onclose = onclose;
  socket.onerror = onerror;
  return {
    url,
    ws,
    socket,
    received,
    onclose,
    onerror,
  };
}

/** A session whose server offered WebTransport */
function setupOffered() {
  const context = setup();
  message(context.ws, OFFER);
  return { ...context, wt: opened.sockets[0] as FakeSocket };
}

const message = (socket: FakeSocket, content: unknown) => {
  socket.onmessage?.({ data: content });
};

/** A session that asked for the move; the server's confirmation is still to come. */
function setupMoving() {
  const context = setupOffered();
  message(context.wt, TOKEN);
  context.received.length = 0;
  return context;
}

describe("UpgradingSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves without losing, repeating or reordering messages", () => {
    const { url, ws, wt, socket, received } = setupOffered();
    expect(wt.url).toBe(`https://${new URL(url).hostname}:8766/#sha256=${HASH}`);
    socket.send("before");
    message(ws, data(1));
    message(wt, TOKEN);
    expect(ws.sent).toEqual(["before", JSON.stringify({ op: "moveConnection", token: "secret" })]);
    message(wt, ADVERTISE); // a copy of the WebSocket's

    socket.send("while moving");
    message(wt, data(3)); // on its own stream, ahead of the confirmation
    message(ws, data(2));
    message(wt, MOVED);
    expect(wt.sent).toEqual(["while moving"]);
    message(wt, data(4));
    expect(received).toEqual([OFFER, [1, 1], [1, 2]]);
    expect(ws.close).not.toHaveBeenCalled();

    message(ws, MOVED);
    expect(received).toEqual([OFFER, [1, 1], [1, 2], [1, 3], [1, 4]]);
    expect(ws.close).toHaveBeenCalled();
    message(wt, ADVERTISE);
    socket.send("after");
    expect(received.at(-1)).toBe(ADVERTISE);
    expect(wt.sent).toEqual(["while moving", "after"]);
  });

  it("moves to the bridge's own address when the WebSocket goes through a tunnel", () => {
    opened.sockets = [];
    const url = "ws://127.0.0.1:41000/";
    const ws = new FakeSocket(url);
    new UpgradingSocket(url, ws, "[2001:db8::7]");
    message(ws, OFFER);
    expect((opened.sockets[0] as FakeSocket).url).toBe(
      `https://[2001:db8::7]:8766/#sha256=${HASH}`,
    );
  });

  it.each(["evil.example/#", "evil.example/", "user@evil.example", "evil.example:1", ""])(
    "stays on WebSocket when the bridge's own address is %j",
    (directHost) => {
      opened.sockets = [];
      const url = "ws://127.0.0.1:41000/";
      const ws = new FakeSocket(url);
      new UpgradingSocket(url, ws, directHost);
      message(ws, OFFER);
      expect(opened.sockets).toEqual([]);
    },
  );

  it("moves when the WebSocket's last message arrives before the confirmation", () => {
    const { ws, wt, received } = setupMoving();
    message(wt, data(1));
    message(ws, MOVED);
    expect(received).toEqual([]);
    message(wt, MOVED);
    expect(received).toEqual([[1, 1]]);
    expect(ws.close).toHaveBeenCalled();
  });

  it.each([
    [1, 2, 3, [2, 3]],
    [undefined, 2, 1, [2]], // the newer one is still on its own stream
  ])(
    "never lets the server's clock go backwards (%s, %s, %s)",
    (first, second, third, expected) => {
      const { ws, wt, received } = setupMoving();
      if (first != undefined) {
        message(wt, time(first));
      }
      message(ws, time(second));
      message(wt, time(third));
      message(wt, MOVED);
      message(ws, MOVED);
      expect(received.map((bytes) => (bytes as number[])[1])).toEqual(expected);
    },
  );

  it.each([
    ["no offer", serverInfo({ proxy: "true" })],
    ["no metadata", serverInfo()],
    ["an invalid port", serverInfo({ "webtransport.port": "99999" })],
    ["a port that is none", serverInfo({ "webtransport.port": "1/@x" })],
  ])("stays on WebSocket with %s", (_name, info) => {
    const { ws, received } = setup();
    message(ws, info);
    message(ws, data(1));
    expect(opened.sockets).toEqual([]);
    expect(received).toEqual([info, [1, 1]]);
  });

  it("stays on WebSocket, silently, when WebTransport can't connect", () => {
    const { ws, wt, socket, received, onclose, onerror } = setupOffered();
    wt.onerror?.({ error: new Error("blocked") });
    wt.onclose?.({ code: 1006 });
    message(ws, data(1));
    socket.send("x");
    expect(received).toEqual([OFFER, [1, 1]]);
    expect(ws.sent).toEqual(["x"]);
    expect(onclose).not.toHaveBeenCalled();
    expect(onerror).not.toHaveBeenCalled();
  });

  it.each([
    ["another server", serverInfo({ "webtransport.token": "secret" }, "other")],
    ["a server without the token", serverInfo()],
  ])("stays on WebSocket when WebTransport reaches %s", (_name, info) => {
    const { ws, wt, onclose } = setupOffered();
    message(wt, info);
    expect(wt.close).toHaveBeenCalled();
    expect(ws.sent).toEqual([]);
    expect(onclose).not.toHaveBeenCalled();
  });

  it("reports a close when the WebSocket breaks before its last message", () => {
    const { ws, wt, received, onclose } = setupMoving();
    message(wt, MOVED);
    message(wt, data(1));
    const event = { code: 1006 };
    ws.onclose?.(event);
    expect(received).toEqual([]);
    expect(onclose).toHaveBeenCalledExactlyOnceWith(event);
    expect(wt.close).toHaveBeenCalled();
  });

  it("reports a close when the WebSocket goes silent before its last message", () => {
    const { ws, wt, received, onclose } = setupMoving();
    message(wt, MOVED);
    vi.advanceTimersByTime(DRAIN_SILENCE_MS - 1);
    message(ws, data(1));
    vi.advanceTimersByTime(DRAIN_SILENCE_MS - 1);
    expect(received).toEqual([[1, 1]]);
    expect(onclose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it("reports a close when the server doesn't confirm the move", () => {
    const { ws, wt, onclose } = setupMoving();
    vi.advanceTimersByTime(MOVE_TIMEOUT_MS);
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(ws.close).toHaveBeenCalled();
    expect(wt.close).toHaveBeenCalled();
  });

  it("reports the WebSocket's close, and ends the attempt with it", () => {
    const { ws, wt, onclose } = setupOffered();
    const event = { code: 1006 };
    ws.onclose?.(event);
    expect(onclose).toHaveBeenCalledExactlyOnceWith(event);
    expect(wt.close).toHaveBeenCalled();
  });

  it("closes the connection in use", () => {
    const before = setup();
    before.socket.close();
    message(before.ws, OFFER);
    expect(before.ws.close).toHaveBeenCalled();
    expect(opened.sockets).toEqual([]);

    const after = setupMoving();
    message(after.wt, MOVED);
    message(after.ws, MOVED);
    after.socket.close();
    expect(after.wt.close).toHaveBeenCalled();
    expect(after.onclose).toHaveBeenCalledTimes(1);
  });
});

describe("canUpgradeToWebTransport", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebTransport", vi.fn());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ["ws://192.0.2.100:8766", true],
    ["wss://robot.example.com/bridge", true],
    ["ws://localhost:8765", false],
    ["ws://127.0.0.1:8765", false],
    ["ws://[::1]:8765", false],
  ])("%s → %s", (url, expected) => {
    expect(canUpgradeToWebTransport(url)).toBe(expected);
  });

  it("is true for a tunnel to a bridge with its own address", () => {
    expect(canUpgradeToWebTransport("ws://127.0.0.1:41000")).toBe(false);
    expect(canUpgradeToWebTransport("ws://127.0.0.1:41000", "192.0.2.100")).toBe(true);
    expect(canUpgradeToWebTransport("ws://127.0.0.1:41000", "localhost")).toBe(false);
  });

  it("is false in a browser without WebTransport", () => {
    vi.stubGlobal("WebTransport", undefined);
    expect(canUpgradeToWebTransport("ws://192.0.2.100:8766")).toBe(false);
  });

  function moved(url: string) {
    opened.sockets = [];
    const ws = new FakeSocket(url);
    const socket = new UpgradingSocket(url, ws);
    message(ws, OFFER);
    const wt = opened.sockets[0] as FakeSocket;
    message(wt, TOKEN);
    message(wt, MOVED);
    message(ws, MOVED);
    return { socket, wt };
  }

  it("gives up on an address whose WebTransport keeps breaking soon after the move", () => {
    const { url } = setup();
    const dropAfter = (ms: number) => {
      const { wt } = moved(url);
      vi.advanceTimersByTime(ms);
      message(wt, data(1));
      vi.advanceTimersByTime(STABLE_CONNECTION_MS); // until the browser notices
      wt.onclose?.({ code: 1006 });
    };
    dropAfter(1000);
    dropAfter(STABLE_CONNECTION_MS); // it works after all
    dropAfter(1000);
    expect(canUpgradeToWebTransport(url)).toBe(true);
    dropAfter(1000);
    expect(canUpgradeToWebTransport(url)).toBe(false);
  });

  it("counts a silent session that the player closes, but not one in use", () => {
    const { url } = setup();
    const closeAfterSilence = (ms: number) => {
      const { socket } = moved(url);
      vi.advanceTimersByTime(ms);
      socket.close();
    };
    closeAfterSilence(1000);
    closeAfterSilence(1000);
    expect(canUpgradeToWebTransport(url)).toBe(true);
    closeAfterSilence(20_000);
    closeAfterSilence(20_000);
    expect(canUpgradeToWebTransport(url)).toBe(false);
  });
});
