// SPDX-License-Identifier: MPL-2.0

import {
  encodeControlRecord,
  isWebTransportUrl,
  MAX_RECORD_BYTES,
  parseCertificateHash,
  RecordLengthError,
  RecordReader,
  webSocketUrlOf,
  WebTransportSocket,
} from "./webTransportBackend";

function controlRecord(kind: number, payload: Uint8Array): Uint8Array {
  const record = new Uint8Array(5 + payload.byteLength);
  record[0] = kind;
  new DataView(record.buffer).setUint32(1, payload.byteLength, true);
  record.set(payload, 5);
  return record;
}

function streamRecord(payload: Uint8Array): Uint8Array {
  const record = new Uint8Array(4 + payload.byteLength);
  new DataView(record.buffer).setUint32(0, payload.byteLength, true);
  record.set(payload, 4);
  return record;
}

describe("RecordReader", () => {
  it("splits records across and within chunks", () => {
    const reader = new RecordReader(5);
    const bytes = new Uint8Array([
      ...controlRecord(1, new Uint8Array([7, 8])),
      ...controlRecord(2, new Uint8Array([])),
      ...controlRecord(2, new Uint8Array([9])),
    ]);
    expect(reader.push(bytes.slice(0, 3))).toEqual([]);
    const first = reader.push(bytes.slice(3, 12));
    expect(first.map(({ header, payload }) => [header[0], [...new Uint8Array(payload)]])).toEqual([
      [1, [7, 8]],
      [2, []],
    ]);
    const rest = reader.push(bytes.slice(12));
    expect(rest.map(({ payload }) => [...new Uint8Array(payload)])).toEqual([[9]]);
  });
});

describe("RecordReader large records", () => {
  it("reassembles a multi-megabyte record from small chunks", () => {
    const payload = new Uint8Array(8 * 1024 * 1024);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = i % 251;
    }
    const bytes = streamRecord(payload);
    const reader = new RecordReader(4);
    const records = [];
    for (let offset = 0; offset < bytes.length; offset += 1200) {
      records.push(...reader.push(bytes.subarray(offset, offset + 1200)));
    }
    expect(records).toHaveLength(1);
    expect(new Uint8Array(records[0]!.payload)).toEqual(payload);
  });

  it("rejects a length above the limit before buffering it", () => {
    const header = new Uint8Array(4);
    new DataView(header.buffer).setUint32(0, MAX_RECORD_BYTES + 1, true);
    expect(() => new RecordReader(4).push(header)).toThrow(RecordLengthError);
  });
});

describe("parseCertificateHash", () => {
  const hex = "ab".repeat(32);
  it.each([
    ["", undefined],
    ["#other", undefined],
    [`#sha256=${hex}`, Array(32).fill(0xab)],
    [`#SHA256=${hex.toUpperCase()}`, Array(32).fill(0xab)],
    [`#sha256=${Array(32).fill("AB").join(":")}`, Array(32).fill(0xab)],
  ])("%s", (fragment, expected) => {
    const hash = parseCertificateHash(fragment);
    expect(hash == undefined ? undefined : [...hash]).toEqual(expected);
  });

  it.each(["#sha256=", "#sha256=abc", `#sha256=${"zz".repeat(32)}`])("rejects %s", (fragment) => {
    expect(() => parseCertificateHash(fragment)).toThrow("64 hex digits");
  });
});

describe("encodeControlRecord", () => {
  it("frames text and binary", () => {
    expect([...encodeControlRecord("hi")]).toEqual([1, 2, 0, 0, 0, 104, 105]);
    expect([...encodeControlRecord(new Uint8Array([1, 2, 3]).subarray(1))]).toEqual([
      2, 2, 0, 0, 0, 2, 3,
    ]);
    expect([...encodeControlRecord(new Uint8Array([4]).buffer)]).toEqual([2, 1, 0, 0, 0, 4]);
  });
});

describe("webSocketUrlOf", () => {
  it.each([
    [`https://192.0.2.10:8766/#sha256=${"ab".repeat(32)}`, "ws://192.0.2.10:8766"],
    [`https://[2001:db8::1]:8766/#SHA256=${"ab".repeat(32)}`, "ws://[2001:db8::1]:8766"],
    [`https://192.0.2.10/#sha256=${"ab".repeat(32)}`, "ws://192.0.2.10:443"],
    ["https://robot.example.com:8766/", undefined],
    ["not a url", undefined],
  ])("%s → %s", (url, expected) => {
    expect(webSocketUrlOf(url)).toBe(expected);
  });
});

describe("isWebTransportUrl", () => {
  it.each([
    ["https://localhost:8766/", true],
    ["HTTPS://localhost:8766/", true],
    [" https://localhost:8766/", true],
    ["not a url", false],
    ["wss://localhost:8765", false],
    ["ws://localhost:8765", false],
  ])("%s → %s", (url, expected) => {
    expect(isWebTransportUrl(url)).toBe(expected);
  });
});

class FakeWebTransport {
  public static last: FakeWebTransport | undefined;
  public url: string;
  public options: WebTransportOptions | undefined;
  public ready = Promise.resolve();
  public closed: Promise<WebTransportCloseInfo>;
  public written: Uint8Array[] = [];
  public control: ReadableStreamDefaultController<Uint8Array> | undefined;
  public uni: ReadableStreamDefaultController<ReadableStream<Uint8Array>> | undefined;
  public incomingBidirectionalStreams: ReadableStream<{
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
  }>;
  public incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  public closeCalls = 0;
  #resolveClosed!: (info: WebTransportCloseInfo) => void;

  public constructor(url: string, options?: WebTransportOptions) {
    FakeWebTransport.last = this;
    this.url = url;
    this.options = options;
    this.closed = new Promise((resolve) => {
      this.#resolveClosed = resolve;
    });
    const readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.control = controller;
      },
    });
    const writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.written.push(chunk);
      },
    });
    this.incomingBidirectionalStreams = new ReadableStream({
      start: (controller) => {
        controller.enqueue({ readable, writable });
      },
    });
    this.incomingUnidirectionalStreams = new ReadableStream({
      start: (controller) => {
        this.uni = controller;
      },
    });
  }

  public close(): void {
    this.closeCalls++;
  }

  public serverClose(info: WebTransportCloseInfo): void {
    this.#resolveClosed(info);
  }
}

describe("WebTransportSocket", () => {
  beforeEach(() => {
    vi.stubGlobal("WebTransport", FakeWebTransport);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function openSocket(url: string) {
    const socket = new WebTransportSocket(url);
    const events: unknown[] = [];
    socket.onmessage = ({ data }) => events.push(data);
    socket.onclose = (event) => events.push({ close: event });
    socket.onerror = (event) => events.push({ error: event });
    await new Promise<void>((resolve) => {
      socket.onopen = () => {
        resolve();
      };
    });
    return { socket, events, transport: FakeWebTransport.last! };
  }

  it("pins the certificate hash from the URL fragment", async () => {
    const hash = "ab".repeat(32);
    const { transport } = await openSocket(`https://localhost:8766/#sha256=${hash}`);
    expect(transport.url).toBe("https://localhost:8766/");
    const pinned = transport.options?.serverCertificateHashes?.[0];
    expect(pinned?.algorithm).toBe("sha-256");
    expect([...new Uint8Array(pinned!.value as ArrayBuffer)]).toEqual(Array(32).fill(0xab));
  });

  it("delivers control and subscription messages, and sends on the control stream", async () => {
    const { socket, events, transport } = await openSocket("https://localhost:8766/");
    expect(transport.options).toBeUndefined();

    transport.control!.enqueue(controlRecord(1, new TextEncoder().encode('{"op":"serverInfo"}')));
    transport.control!.enqueue(controlRecord(2, new Uint8Array([2, 1])));
    let subscription!: ReadableStreamDefaultController<Uint8Array>;
    transport.uni!.enqueue(
      new ReadableStream({
        start: (controller) => {
          subscription = controller;
        },
      }),
    );
    await vi.waitFor(() => {
      expect(subscription).toBeDefined();
    });
    subscription.enqueue(streamRecord(new Uint8Array([1, 5, 6])));
    await vi.waitFor(() => {
      expect(events).toHaveLength(3);
    });
    expect(events[0]).toBe('{"op":"serverInfo"}');
    expect([...new Uint8Array(events[1] as ArrayBuffer)]).toEqual([2, 1]);
    expect([...new Uint8Array(events[2] as ArrayBuffer)]).toEqual([1, 5, 6]);

    socket.send('{"op":"subscribe"}');
    await vi.waitFor(() => {
      expect(transport.written).toHaveLength(1);
    });
    expect(transport.written[0]).toEqual(encodeControlRecord('{"op":"subscribe"}'));
  });

  it("closes once when the server ends the session", async () => {
    const { socket, events, transport } = await openSocket("https://localhost:8766/");
    transport.serverClose({ closeCode: 0, reason: "bye" });
    await vi.waitFor(() => {
      expect(events).toEqual([{ close: { code: 0, reason: "bye", wasClean: true } }]);
    });
    socket.close();
    expect(events).toHaveLength(1);
    expect(transport.closeCalls).toBe(1);
  });

  it.each([
    ["the browser has no WebTransport", "https://localhost:8766/", "does not support WebTransport"],
    ["the certificate hash is malformed", "https://localhost:8766/#sha256=abc", "64 hex digits"],
  ])("refuses without retrying when %s", async (_case, url, message) => {
    if (message.includes("support")) {
      vi.stubGlobal("WebTransport", undefined);
    }
    const socket = new WebTransportSocket(url);
    const events: unknown[] = [];
    socket.onerror = (event) => events.push(event);
    socket.onclose = (event) => events.push(event);
    await vi.waitFor(() => {
      expect(events).toHaveLength(2);
    });
    expect((events[0] as { error: Error }).error.message).toContain(message);
    expect(events[1]).toMatchObject({ retryable: false, reason: expect.stringContaining(message) });
  });

  it("fails the session when the control stream ends", async () => {
    const { events, transport } = await openSocket("https://localhost:8766/");
    transport.control!.close();
    await vi.waitFor(() => {
      expect(events).toHaveLength(2);
    });
    expect((events[0] as { error: { error: Error } }).error.error.message).toContain(
      "control stream ended",
    );
    expect(events[1]).toEqual({ close: { code: 1006, reason: "", wasClean: false } });
  });

  it("fails the session on a corrupt subscription stream", async () => {
    const { events, transport } = await openSocket("https://localhost:8766/");
    const header = new Uint8Array(4);
    new DataView(header.buffer).setUint32(0, MAX_RECORD_BYTES + 1, true);
    transport.uni!.enqueue(
      new ReadableStream({
        start: (controller) => {
          controller.enqueue(header);
        },
      }),
    );
    await vi.waitFor(() => {
      expect(events).toHaveLength(2);
    });
    expect((events[0] as { error: { error: Error } }).error.error).toBeInstanceOf(
      RecordLengthError,
    );
    expect(events[1]).toEqual({ close: { code: 1006, reason: "", wasClean: false } });
  });

  it("reports a failed connection as an error and a close", async () => {
    class FailingWebTransport extends FakeWebTransport {
      public override ready = Promise.reject(new Error("unreachable"));
    }
    vi.stubGlobal("WebTransport", FailingWebTransport);
    const socket = new WebTransportSocket("https://localhost:8766/");
    const events: unknown[] = [];
    socket.onerror = (event) => events.push(event);
    socket.onclose = (event) => events.push(event);
    await vi.waitFor(() => {
      expect(events).toHaveLength(2);
    });
    expect((events[0] as { error: Error }).error.message).toBe("unreachable");
    expect(events[1]).toEqual({ code: 1006, reason: "", wasClean: false });
  });
});
