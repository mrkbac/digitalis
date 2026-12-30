// SPDX-License-Identifier: MPL-2.0

import Log from "@digitalis/log";
import {
  BinaryOpcode,
  type IWebSocket,
  type ServerInfo,
} from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer/protocol/protocol";
import { STABLE_CONNECTION_MS } from "@digitalis/suite-base/players/LiveConnectionBackend";
import { isLoopback } from "@digitalis/suite-base/players/wsProxyOrigins";

import { WebTransportSocket } from "./webTransportBackend";

// Moves a WebSocket session to WebTransport when the bridge offers it, without the player noticing:
//
// 1. serverInfo's metadata on the WebSocket names the WebTransport port ("webtransport.port") and,
//    for a self-signed certificate, its hash ("webtransport.sha256").
// 2. The WebTransport session's own serverInfo carries a token ("webtransport.token"). Sent back
//    over the WebSocket, `{"op":"moveConnection","token":…}` moves the subscriptions.
// 3. The server answers `{"op":"connectionMoved"}` on both. On WebTransport everything before it
//    was a copy of what the WebSocket got; on the WebSocket nothing follows it. Messages from
//    WebTransport wait until then, so none is lost, repeated or out of order.
//
// Until step 2 any failure just leaves the WebSocket in use. If either side breaks between steps 2 and
// 3, messages may be missing, so the socket closes and the player reconnects.

const log = Log.getLogger(__filename);

/** How long the server may take to confirm the move; client messages wait for it. */
export const MOVE_TIMEOUT_MS = 10_000;
/**
 * After the move, a WebSocket silent for this long is dead. Long, as a large message on a slow link
 * looks silent until all of it arrived.
 */
export const DRAIN_SILENCE_MS = 30_000;
/** Closing a session that went silent for this long counts as a drop: the player gave up on it. */
const DEAD_SILENCE_MS = 10_000;
/** An address stays on WebSocket once WebTransport broke soon after the move this often in a row. */
export const MAX_EARLY_DROPS = 2;

const MOVED_OP = "connectionMoved";
/** Longer messages aren't parsed to look for {@link MOVED_OP}. */
const MAX_MOVED_LENGTH = 100;

const earlyDropsByUrl = new Map<string, number>();

function countDrop(url: string, movedForMs: number): void {
  const isEarly = movedForMs < STABLE_CONNECTION_MS;
  earlyDropsByUrl.set(url, isEarly ? (earlyDropsByUrl.get(url) ?? 0) + 1 : 0);
}

/**
 * Whether a WebSocket to `url` could move: a local bridge gains nothing from it. `directHost` is the
 * bridge's own address when `url` only leads to it through a tunnel, which can't carry WebTransport.
 */
export function canUpgradeToWebTransport(url: string, directHost?: string): boolean {
  const hostname = directHost ?? URL.parse(url)?.hostname;
  return (
    typeof WebTransport !== "undefined" &&
    hostname != undefined &&
    !isLoopback(hostname) &&
    (earlyDropsByUrl.get(url) ?? 0) < MAX_EARLY_DROPS
  );
}

function webTransportUrl(hostname: string, metadata: ServerInfo["metadata"]): string | undefined {
  const port = metadata?.["webtransport.port"];
  if (port == undefined || !/^\d+$/.test(port)) {
    return undefined;
  }
  const hash = metadata?.["webtransport.sha256"];
  const fragment = hash != undefined ? `#sha256=${hash}` : "";
  const url = URL.parse(`https://${hostname}:${port}/${fragment}`);
  // A link can name any directHost: more than a host name could cut off the certificate hash
  return url?.hostname === hostname ? url.href : undefined;
}

function parseServerInfo(data: unknown): ServerInfo | undefined {
  if (typeof data !== "string") {
    return undefined;
  }
  try {
    const message = JSON.parse(data) as Partial<ServerInfo> | undefined;
    return message?.op === "serverInfo" ? (message as ServerInfo) : undefined;
  } catch {
    return undefined; // the player reports it
  }
}

function isMoved(data: unknown): boolean {
  if (typeof data !== "string" || data.length > MAX_MOVED_LENGTH) {
    return false;
  }
  try {
    return (JSON.parse(data) as { op?: unknown } | undefined)?.op === MOVED_OP;
  } catch {
    return false;
  }
}

function binaryOpcode(data: unknown): number | undefined {
  return data instanceof ArrayBuffer ? new Uint8Array(data)[0] : undefined;
}

function serverTime(data: ArrayBuffer): bigint {
  return data.byteLength >= 9 ? new DataView(data).getBigUint64(1, true) : 0n;
}

/** The player's socket: `webSocket`, and later the WebTransport session it moved to. */
export class UpgradingSocket implements IWebSocket {
  /** Both sides deliver array buffers; not to be changed */
  public binaryType = "arraybuffer";
  public protocol = "";
  public onerror: ((event: unknown) => void) | undefined = undefined;
  public onopen: ((event: unknown) => void) | undefined = undefined;
  public onclose: ((event: unknown) => void) | undefined = undefined;
  public onmessage: ((event: { data: unknown }) => void) | undefined = undefined;

  readonly #url: string;
  readonly #directHost: string | undefined;
  /** Undefined once it has delivered everything after a move */
  #webSocket: IWebSocket | undefined;
  #webTransport: IWebSocket | undefined;
  #sessionId: string | undefined;
  #hasServerInfo = false;
  #closed = false;
  /** Client messages from asking for the move until the server confirms it */
  #outgoing: Parameters<IWebSocket["send"]>[0][] | undefined;
  /** When the server confirmed the move, from which on client messages go to WebTransport */
  #movedAtMs: number | undefined;
  /** The WebSocket has nothing more to deliver */
  #drained = false;
  /** Received over WebTransport while the WebSocket still delivers */
  #held: unknown[] = [];
  /** The newest server time held back */
  #heldTime: ArrayBuffer | undefined;
  /** The WebSocket's newest server time: an older one held back would turn the clock back */
  #webSocketTime = 0n;
  /** When WebTransport last delivered something */
  #receivedAtMs = 0;
  #timeout: ReturnType<typeof setTimeout> | undefined;

  public constructor(url: string, webSocket: IWebSocket, directHost?: string) {
    this.#url = url;
    this.#directHost = directHost;
    this.#webSocket = webSocket;
    webSocket.binaryType = this.binaryType;
    webSocket.onopen = (event) => {
      this.protocol = webSocket.protocol;
      this.onopen?.(event);
    };
    webSocket.onerror = (event) => {
      if (this.#movedAtMs == undefined) {
        this.onerror?.(event);
      }
    };
    webSocket.onclose = (event) => {
      if (this.#movedAtMs != undefined) {
        this.#countDrop();
      }
      this.#finish(event);
    };
    webSocket.onmessage = ({ data }) => {
      this.#onWebSocketMessage(data);
    };
  }

  public send(data: Parameters<IWebSocket["send"]>[0]): void {
    if (this.#outgoing) {
      this.#outgoing.push(data);
    } else {
      (this.#movedAtMs != undefined ? this.#webTransport : this.#webSocket)?.send(data);
    }
  }

  public close(): void {
    if (this.#movedAtMs != undefined) {
      if (Date.now() - this.#receivedAtMs >= DEAD_SILENCE_MS) {
        this.#countDrop();
      }
      this.#finish({ code: 1000, reason: "", wasClean: true });
      return;
    }
    this.#hasServerInfo = true; // one still on its way no longer starts a move
    this.#dropWebTransport();
    this.#webSocket?.close(); // its close event ends this socket
  }

  #onWebSocketMessage(data: unknown): void {
    if ((this.#outgoing != undefined || this.#movedAtMs != undefined) && isMoved(data)) {
      this.#drained = true;
      this.#finishMove();
      return;
    }
    if (this.#movedAtMs != undefined) {
      this.#awaitDrain();
    }
    if (binaryOpcode(data) === BinaryOpcode.TIME) {
      this.#webSocketTime = serverTime(data as ArrayBuffer);
    }
    this.onmessage?.({ data });
    if (!this.#hasServerInfo && !this.#closed) {
      const serverInfo = parseServerInfo(data);
      if (serverInfo) {
        this.#hasServerInfo = true;
        this.#sessionId = serverInfo.sessionId;
        const url = webTransportUrl(
          this.#directHost ?? new URL(this.#url).hostname,
          serverInfo.metadata,
        );
        if (url != undefined && serverInfo.sessionId != undefined) {
          this.#openWebTransport(url);
        }
      }
    }
  }

  #openWebTransport(url: string): void {
    // No deadline: the browser may be asking the user for access to the local network, and
    // meanwhile the WebSocket serves the player
    const webTransport = new WebTransportSocket(url);
    this.#webTransport = webTransport;
    webTransport.onmessage = ({ data }) => {
      this.#onWebTransportMessage(data);
    };
    webTransport.onerror = (event) => {
      if (this.#movedAtMs != undefined) {
        this.onerror?.(event);
      } else {
        log.info("WebTransport is not available:", (event as { error?: unknown }).error);
      }
    };
    webTransport.onclose = (event) => {
      if (this.#movedAtMs == undefined && this.#outgoing == undefined) {
        this.#dropWebTransport();
        return;
      }
      this.#countDrop();
      this.#finish(event);
    };
  }

  /** Lasting until the last message, not until the browser noticed: that can take long */
  #countDrop(): void {
    countDrop(this.#url, this.#receivedAtMs - (this.#movedAtMs ?? this.#receivedAtMs));
  }

  #onWebTransportMessage(data: unknown): void {
    this.#receivedAtMs = Date.now();
    if (this.#movedAtMs != undefined && this.#webSocket == undefined) {
      this.onmessage?.({ data });
    } else if (typeof data !== "string") {
      // Binary messages have their own streams, which can overtake the server's confirmation.
      // Those of subscriptions only start with the move.
      const opcode = binaryOpcode(data);
      if (opcode === BinaryOpcode.TIME) {
        this.#heldTime = data as ArrayBuffer;
      } else if (opcode === BinaryOpcode.MESSAGE_DATA || this.#movedAtMs != undefined) {
        this.#held.push(data);
      }
    } else if (this.#movedAtMs != undefined) {
      this.#held.push(data);
    } else if (this.#outgoing == undefined) {
      this.#requestMove(data);
    } else if (isMoved(data)) {
      this.#onMoved();
    }
  }

  #requestMove(data: string): void {
    const serverInfo = parseServerInfo(data);
    const token = serverInfo?.metadata?.["webtransport.token"];
    if (token == undefined || serverInfo?.sessionId !== this.#sessionId) {
      log.info("The WebTransport address belongs to another server");
      this.#dropWebTransport();
      return;
    }
    // Typed string | undefined, but an object always serializes
    this.#webSocket?.send(JSON.stringify({ op: "moveConnection", token }) ?? "");
    this.#outgoing = [];
    this.#timeout = setTimeout(() => {
      this.#countDrop();
      this.#finish({ code: 1006, reason: "The server did not move the session", wasClean: false });
    }, MOVE_TIMEOUT_MS);
  }

  #onMoved(): void {
    this.#movedAtMs = Date.now();
    const outgoing = this.#outgoing ?? [];
    this.#outgoing = undefined;
    for (const data of outgoing) {
      this.#webTransport?.send(data);
    }
    log.info(`Moved ${this.#url} to WebTransport`);
    this.#awaitDrain();
    this.#finishMove();
  }

  #awaitDrain(): void {
    clearTimeout(this.#timeout);
    this.#timeout = setTimeout(() => {
      this.#countDrop();
      this.#finish({ code: 1006, reason: "The WebSocket went silent", wasClean: false });
    }, DRAIN_SILENCE_MS);
  }

  /** Once both sides are through, deliver what WebTransport held back and use only that. */
  #finishMove(): void {
    if (!this.#drained || this.#movedAtMs == undefined || this.#webSocket == undefined) {
      return;
    }
    clearTimeout(this.#timeout);
    this.#dropWebSocket();
    const time = this.#heldTime;
    const held =
      time != undefined && serverTime(time) >= this.#webSocketTime
        ? [time, ...this.#held]
        : this.#held;
    this.#held = [];
    this.#heldTime = undefined;
    for (const data of held) {
      if (this.#closed) {
        return;
      }
      // As for a batch from the worker: a throw doesn't drop the messages after it
      try {
        this.onmessage?.({ data });
      } catch (error) {
        reportError(error);
      }
    }
  }

  #dropWebSocket(): void {
    const socket = this.#webSocket;
    this.#webSocket = undefined;
    release(socket);
  }

  #dropWebTransport(): void {
    const socket = this.#webTransport;
    this.#webTransport = undefined;
    this.#outgoing = undefined;
    this.#held = [];
    this.#heldTime = undefined;
    clearTimeout(this.#timeout);
    release(socket);
  }

  #finish(event: unknown): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.#dropWebTransport();
    this.#dropWebSocket();
    this.onclose?.(event);
  }
}

function release(socket: IWebSocket | undefined): void {
  if (socket) {
    socket.onopen = socket.onerror = socket.onclose = socket.onmessage = undefined;
    socket.close();
  }
}
