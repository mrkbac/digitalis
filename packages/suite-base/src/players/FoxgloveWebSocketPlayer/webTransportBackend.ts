// SPDX-License-Identifier: MPL-2.0

import type { IWebSocket } from "@digitalis/suite-base/players/FoxgloveWebSocketPlayer/protocol/protocol";
import type { LiveConnectionBackend } from "@digitalis/suite-base/players/LiveConnectionBackend";

// The Foxglove bridge protocol over WebTransport. Messages are the WebSocket protocol's; only the
// framing differs. The server opens one bidirectional control stream carrying every JSON message
// and the remaining binary messages, both ways, as [u8 kind (1 text, 2 binary)][u32 LE length]
// [payload], and one unidirectional stream per subscription carrying [u32 LE length][frame].
// A large image then only delays its own subscription instead of every topic.

const KIND_TEXT = 1;
const KIND_BINARY = 2;
/** A larger record length is a corrupt stream, not a message to buffer. */
export const MAX_RECORD_BYTES = 512 * 1024 * 1024;
/** How long a bridge may take to open its control stream once the session is accepted. */
export const CONTROL_STREAM_TIMEOUT_MS = 10_000;
const UNSUPPORTED =
  "This browser does not support WebTransport. Use Chrome or Edge, or connect with a ws:// URL.";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function isWebTransportUrl(url: string): boolean {
  return URL.parse(url)?.protocol === "https:";
}

/**
 * Whether Chrome may be asking the user to let this site reach the local network, which holds the
 * connection until they answer. Says so too when nothing was asked yet; false in browsers that
 * don't ask.
 */
export async function mayAskForLocalNetwork(): Promise<boolean> {
  try {
    const states = await Promise.all(
      ["local-network", "loopback-network"].map(
        async (name) =>
          // Not in TypeScript's PermissionName yet
          (await navigator.permissions.query({ name: name as PermissionName })).state,
      ),
    );
    return states.includes("prompt");
  } catch {
    return false;
  }
}

/**
 * The certificate hash in a `#sha256=<hex>` URL fragment, as 64 hex digits optionally separated
 * by colons (as browsers show fingerprints). Undefined without the fragment; throws for a bad hash.
 */
export function parseCertificateHash(fragment: string): Uint8Array<ArrayBuffer> | undefined {
  if (!fragment.toLowerCase().startsWith("#sha256=")) {
    return undefined;
  }
  const hex = fragment.slice("#sha256=".length).replaceAll(":", "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error("The #sha256= certificate hash must be 64 hex digits");
  }
  return Uint8Array.fromHex(hex);
}

/**
 * The WebSocket address of the bridge behind a link with a certificate hash: bridges print those and
 * serve both on one port number. Undefined for other addresses, whose certificate is a real one.
 */
export function webSocketUrlOf(url: string): string | undefined {
  const parsed = URL.parse(url);
  // URLs drop their scheme's default port, which differs for ws://
  return parsed?.hash.toLowerCase().startsWith("#sha256=") === true
    ? `ws://${parsed.hostname}:${parsed.port || "443"}`
    : undefined;
}

export class RecordLengthError extends Error {
  public constructor(length: number) {
    super(`WebTransport record of ${length} bytes exceeds the ${MAX_RECORD_BYTES} byte limit`);
  }
}

/**
 * Records of `[header][u32 LE length][payload]`, split from arbitrary chunks. Each byte is copied
 * once, into its record's payload, however the stream splits it.
 */
export class RecordReader {
  #header: Uint8Array;
  #headerFilled = 0;
  #payload: Uint8Array<ArrayBuffer> | undefined;
  #payloadFilled = 0;

  public constructor(headerSize: number) {
    this.#header = new Uint8Array(headerSize);
  }

  /** The records completed by `chunk`, each its header prefix and its own payload buffer. */
  public push(chunk: Uint8Array): { header: Uint8Array; payload: ArrayBuffer }[] {
    const records = [];
    const headerSize = this.#header.byteLength;
    let offset = 0;
    for (;;) {
      if (this.#payload == undefined) {
        const take = Math.min(headerSize - this.#headerFilled, chunk.byteLength - offset);
        this.#header.set(chunk.subarray(offset, offset + take), this.#headerFilled);
        this.#headerFilled += take;
        offset += take;
        if (this.#headerFilled < headerSize) {
          return records;
        }
        const length = new DataView(this.#header.buffer).getUint32(headerSize - 4, true);
        if (length > MAX_RECORD_BYTES) {
          throw new RecordLengthError(length);
        }
        this.#payload = new Uint8Array(length);
        this.#payloadFilled = 0;
      }
      const take = Math.min(
        this.#payload.byteLength - this.#payloadFilled,
        chunk.byteLength - offset,
      );
      this.#payload.set(chunk.subarray(offset, offset + take), this.#payloadFilled);
      this.#payloadFilled += take;
      offset += take;
      if (this.#payloadFilled < this.#payload.byteLength) {
        return records;
      }
      records.push({
        header: this.#header.slice(0, headerSize - 4),
        payload: this.#payload.buffer,
      });
      this.#payload = undefined;
      this.#headerFilled = 0;
    }
  }
}

export function encodeControlRecord(data: string | ArrayBuffer | ArrayBufferView): Uint8Array {
  const payload =
    typeof data === "string"
      ? textEncoder.encode(data)
      : data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const record = new Uint8Array(5 + payload.byteLength);
  record[0] = typeof data === "string" ? KIND_TEXT : KIND_BINARY;
  new DataView(record.buffer).setUint32(1, payload.byteLength, true);
  record.set(payload, 5);
  return record;
}

/** The WebTransport session to a bridge, shaped as the WebSocket the player expects. */
export class WebTransportSocket implements IWebSocket {
  public binaryType = "arraybuffer";
  public protocol = "foxglove.websocket.v1";
  public onerror: ((event: unknown) => void) | undefined = undefined;
  public onopen: ((event: unknown) => void) | undefined = undefined;
  public onclose: ((event: unknown) => void) | undefined = undefined;
  public onmessage: ((event: { data: unknown }) => void) | undefined = undefined;

  #transport: WebTransport | undefined;
  #writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  #closed = false;

  /**
   * `url` is `https://host:port/`, with `#sha256=<hex>` for a server's self-signed certificate.
   * A browser without WebTransport, or a malformed hash, ends in a close that is not retried.
   */
  public constructor(url: string) {
    let hash;
    const parsed = new URL(url);
    try {
      hash = parseCertificateHash(parsed.hash);
    } catch (error) {
      this.#refuse((error as Error).message);
      return;
    }
    if (typeof WebTransport === "undefined") {
      this.#refuse(UNSUPPORTED);
      return;
    }
    parsed.hash = "";
    this.#transport = new WebTransport(
      parsed.href,
      hash != undefined
        ? { serverCertificateHashes: [{ algorithm: "sha-256", value: hash }] }
        : undefined,
    );
    void this.#run(this.#transport);
  }

  public send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.#writer == undefined) {
      throw new Error("WebTransport session is not open");
    }
    this.#writer.write(encodeControlRecord(data)).catch(this.#fail);
  }

  public close(): void {
    this.#finish({ code: 1000, reason: "", wasClean: true });
  }

  /** Close without retrying, after the player has set its handlers. */
  #refuse(reason: string): void {
    queueMicrotask(() => {
      this.onerror?.({ error: new Error(reason) });
      this.#finish({ code: 1006, reason, wasClean: false, retryable: false });
    });
  }

  async #run(transport: WebTransport): Promise<void> {
    try {
      await transport.ready;
      const incoming = transport.incomingBidirectionalStreams.getReader();
      // The player waits without a deadline while the browser may be asking the user, which is over
      const timeout = setTimeout(() => {
        this.#fail(new Error("The bridge did not open its control stream"));
      }, CONTROL_STREAM_TIMEOUT_MS);
      const { value: control } = await incoming.read().finally(() => {
        clearTimeout(timeout);
      });
      incoming.releaseLock();
      if (control == undefined) {
        throw new Error("WebTransport session closed before its control stream opened");
      }
      this.#writer = control.writable.getWriter();
      if (this.#closed) {
        return;
      }
      this.onopen?.({});
      // Without the control stream no response can arrive, so its end ends the session
      this.#readControl(control.readable as ReadableStream<Uint8Array>).then(() => {
        this.#fail(new Error("WebTransport control stream ended"));
      }, this.#fail);
      void this.#readSubscriptions(transport).catch(this.#fail);
      const info = await transport.closed;
      this.#finish({
        code: info.closeCode ?? 1000,
        reason: info.reason ?? "",
        wasClean: true,
      });
    } catch (error) {
      this.#fail(error);
    }
  }

  async #readControl(readable: ReadableStream<Uint8Array>): Promise<void> {
    const records = new RecordReader(5);
    for await (const chunk of readable) {
      for (const { header, payload } of records.push(chunk)) {
        if (this.#closed) {
          return;
        }
        this.onmessage?.({
          data: header[0] === KIND_TEXT ? textDecoder.decode(payload) : payload,
        });
      }
    }
  }

  async #readSubscriptions(transport: WebTransport): Promise<void> {
    for await (const stream of transport.incomingUnidirectionalStreams) {
      // A reset stream (an unsubscribed topic) just ends its own reader; a corrupt one fails all
      void this.#readSubscription(stream as ReadableStream<Uint8Array>).catch((error: unknown) => {
        if (error instanceof RecordLengthError) {
          this.#fail(error);
        }
      });
    }
  }

  async #readSubscription(readable: ReadableStream<Uint8Array>): Promise<void> {
    const records = new RecordReader(4);
    for await (const chunk of readable) {
      for (const { payload } of records.push(chunk)) {
        if (this.#closed) {
          return;
        }
        this.onmessage?.({ data: payload });
      }
    }
  }

  #fail = (error: unknown): void => {
    if (this.#closed) {
      return;
    }
    this.onerror?.({
      error: error instanceof Error ? error : new Error(String(error)),
    });
    this.#finish({ code: 1006, reason: "", wasClean: false });
  };

  #finish(event: { code: number; reason: string; wasClean: boolean; retryable?: boolean }): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    try {
      this.#transport?.close();
    } catch {
      // Already closed or failed
    }
    this.onclose?.(event);
  }
}

export const webTransportBackend: LiveConnectionBackend = {
  open(url) {
    return new WebTransportSocket(url);
  },
};
