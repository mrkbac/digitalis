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
const CERT_HASH_FRAGMENT = /^#sha256=([0-9a-f]{64})$/i;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function isWebTransportUrl(url: string): boolean {
  return url.startsWith("https://");
}

/** Records of `[header][u32 LE length][payload]`, split from arbitrary chunks. */
export class RecordReader {
  #headerSize: number;
  #buffer = new Uint8Array(0);

  public constructor(headerSize: number) {
    this.#headerSize = headerSize;
  }

  /** The records completed by `chunk`, each its header prefix and its own payload buffer. */
  public push(chunk: Uint8Array): { header: Uint8Array; payload: ArrayBuffer }[] {
    let buffer = chunk;
    if (this.#buffer.byteLength > 0) {
      buffer = new Uint8Array(this.#buffer.byteLength + chunk.byteLength);
      buffer.set(this.#buffer);
      buffer.set(chunk, this.#buffer.byteLength);
    }
    const records = [];
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let offset = 0;
    while (buffer.byteLength - offset >= this.#headerSize) {
      const length = view.getUint32(offset + this.#headerSize - 4, true);
      const end = offset + this.#headerSize + length;
      if (end > buffer.byteLength) {
        break;
      }
      records.push({
        header: buffer.slice(offset, offset + this.#headerSize - 4),
        payload: buffer.slice(offset + this.#headerSize, end).buffer,
      });
      offset = end;
    }
    this.#buffer = buffer.slice(offset);
    return records;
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

  #transport: WebTransport;
  #writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  #closed = false;

  /** `url` is `https://host:port/`, with `#sha256=<hex>` for a server's self-signed certificate. */
  public constructor(url: string) {
    const parsed = new URL(url);
    const hash = CERT_HASH_FRAGMENT.exec(parsed.hash)?.[1];
    parsed.hash = "";
    this.#transport = new WebTransport(
      parsed.href,
      hash != undefined
        ? {
            serverCertificateHashes: [{ algorithm: "sha-256", value: hexToBytes(hash) }],
          }
        : undefined,
    );
    void this.#run();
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

  async #run(): Promise<void> {
    try {
      await this.#transport.ready;
      const incoming = this.#transport.incomingBidirectionalStreams.getReader();
      const { value: control } = await incoming.read();
      incoming.releaseLock();
      if (control == undefined) {
        throw new Error("WebTransport session closed before its control stream opened");
      }
      this.#writer = control.writable.getWriter();
      if (this.#closed) {
        return;
      }
      this.onopen?.({});
      void this.#readControl(control.readable as ReadableStream<Uint8Array>).catch(this.#fail);
      void this.#readSubscriptions().catch(this.#fail);
      const info = await this.#transport.closed;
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

  async #readSubscriptions(): Promise<void> {
    for await (const stream of this.#transport.incomingUnidirectionalStreams) {
      // A reset stream (an unsubscribed topic) just ends its own reader
      void this.#readSubscription(stream as ReadableStream<Uint8Array>).catch(() => {});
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

  #finish(event: { code: number; reason: string; wasClean: boolean }): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    try {
      this.#transport.close();
    } catch {
      // Already closed or failed
    }
    this.onclose?.(event);
  }
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export const webTransportBackend: LiveConnectionBackend = {
  open(url) {
    return new WebTransportSocket(url);
  },
};
