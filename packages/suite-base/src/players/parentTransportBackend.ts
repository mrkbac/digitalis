// SPDX-License-Identifier: MPL-2.0

import type { IWebSocket } from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer/protocol/protocol";
import type { LiveConnectionBackend } from "@digitalis/suite-base/players/LiveConnectionBackend";

/** What this side sends over the port; names and shapes are the embed SDK's. */
export type ToParentTransport =
  | { type: "connect"; url: string; protocols: string[] }
  | { type: "send"; data: string | ArrayBuffer }
  | { type: "close" };

/** What the side that owns the connection answers. */
export type FromParentTransport =
  | { type: "open"; protocol?: string }
  | { type: "message"; data: string | ArrayBuffer }
  | { type: "error"; message: string }
  | { type: "close"; code?: number; reason?: string; wasClean?: boolean };

/** How long the owner may take to confirm a close (its page may be gone). */
const CLOSE_TIMEOUT_MS = 1000;

/** One connection over the port, shaped like a WebSocket. */
class ParentTransportSocket implements IWebSocket {
  public binaryType: string = "";
  public protocol: string = "";
  public onerror: IWebSocket["onerror"] = undefined;
  public onopen: IWebSocket["onopen"] = undefined;
  public onclose: IWebSocket["onclose"] = undefined;
  public onmessage: IWebSocket["onmessage"] = undefined;

  #port: MessagePort;
  #closed = false;

  public constructor(port: MessagePort, url: string, protocols: string[]) {
    this.#port = port;
    this.#post({ type: "connect", url, protocols });
  }

  public send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.#closed) {
      throw new Error("Can't send message over closed connection");
    }
    if (typeof data === "string") {
      this.#post({ type: "send", data });
      return;
    }
    // Copied so the caller keeps its buffer; the copy is transferred.
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
      : new Uint8Array(data).slice();
    this.#post({ type: "send", data: bytes.buffer }, [bytes.buffer]);
  }

  public close(): void {
    if (this.#closed) {
      return;
    }
    this.#post({ type: "close" });
    // Ends with the owner's answer, so that answer can't end the next connection on this port.
    setTimeout(() => {
      this.#finish({ code: 1006, reason: "No answer to close", wasClean: false });
    }, CLOSE_TIMEOUT_MS);
  }

  public handle(message: FromParentTransport): void {
    if (this.#closed) {
      return;
    }
    switch (message.type) {
      case "open":
        this.protocol = message.protocol ?? "";
        this.onopen?.({});
        break;
      case "message":
        this.onmessage?.({ data: message.data });
        break;
      case "error":
        this.onerror?.({ error: new Error(message.message) });
        break;
      case "close":
        this.#finish({
          code: message.code ?? 1005,
          reason: message.reason ?? "",
          wasClean: message.wasClean ?? false,
        });
        break;
    }
  }

  #finish(event: { code: number; reason: string; wasClean: boolean }): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.onclose?.(event);
  }

  #post(message: ToParentTransport, transfer: Transferable[] = []): void {
    this.#port.postMessage(message, transfer);
  }
}

/**
 * Connections that someone else owns: the page around an embed, or the demo robot's worker. They
 * carry the Foxglove WebSocket protocol over one port, one connection at a time, so the player
 * reconnects by asking for a new connection on the same port.
 */
export function createParentTransportBackend(port: MessagePort): LiveConnectionBackend {
  let current: ParentTransportSocket | undefined;
  port.onmessage = (event: MessageEvent<FromParentTransport>) => {
    current?.handle(event.data);
  };
  return {
    open(url, protocols) {
      current = new ParentTransportSocket(port, url, protocols);
      return current;
    },
    dispose() {
      port.close();
    },
  };
}
