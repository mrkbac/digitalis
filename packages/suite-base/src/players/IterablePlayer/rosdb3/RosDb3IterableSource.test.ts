// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import initSqlite from "@sqlite.org/sqlite-wasm";

import BrowserHttpReader from "@digitalis/suite-base/util/BrowserHttpReader";

import { BLOCK_SIZE, BlockCachedFile } from "./BlockCachedFile";
import { RemoteFile } from "./RemoteFile";
import { RosDb3IterableSource } from "./RosDb3IterableSource";
import { SqliteRosDb3 } from "./SqliteRosDb3";

// FileReaderSync is only available in browser workers. Emulate it for slices backed by bytes.
let fileReads = 0;
class BytesFile extends File {
  readonly #bytes: Uint8Array<ArrayBuffer>;
  public constructor(bytes: Uint8Array<ArrayBuffer>) {
    super([bytes], "test.db3");
    this.#bytes = bytes;
  }
  public override slice(start = 0, end = this.size): Blob {
    return { bytes: this.#bytes.subarray(start, end) } as unknown as Blob;
  }
}
beforeEach(() => {
  vi.stubGlobal(
    "FileReaderSync",
    class {
      public readAsArrayBuffer(blob: Blob): ArrayBuffer {
        fileReads++;
        return (blob as unknown as { bytes: Uint8Array<ArrayBuffer> }).bytes.slice().buffer;
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ns(sec: number): bigint {
  return BigInt(sec) * 1_000_000_000n;
}

const DB3_SCHEMA = `
    CREATE TABLE topics(id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
      serialization_format TEXT NOT NULL, offered_qos_profiles TEXT NOT NULL);
    CREATE TABLE messages(id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL,
      timestamp INTEGER NOT NULL, data BLOB NOT NULL);
    CREATE INDEX timestamp_idx ON messages (timestamp ASC);
`;

/** A .db3 with a "fast" topic at 10 Hz for 100 s and a "rare" one at 1 s and 50 s */
async function makeDb3({
  metadata,
  lateMessage,
}: {
  metadata?: string;
  lateMessage?: boolean;
} = {}): Promise<Uint8Array<ArrayBuffer>> {
  const sqlite = await initSqlite();
  const db = new sqlite.oo1.DB();
  db.exec(`${DB3_SCHEMA}
    INSERT INTO topics VALUES (1, '/fast', 'std_msgs/msg/String', 'cdr', '[]');
    INSERT INTO topics VALUES (2, '/rare', 'std_msgs/msg/String', 'cdr', '[]');
    INSERT INTO topics VALUES (3, '/dense', 'std_msgs/msg/String', 'cdr', '[]');
    INSERT INTO topics VALUES (4, '/tied', 'std_msgs/msg/String', 'cdr', '[]');
    INSERT INTO topics VALUES (5, '/empty', 'std_msgs/msg/String', 'cdr', '[]');
  `);
  db.exec("BEGIN");
  const insert = db.prepare("INSERT INTO messages (topic_id, timestamp, data) VALUES (?, ?, ?)");
  for (let i = 0; i <= 1000; i++) {
    // ~5 KiB messages so the file spans several blocks
    insert.bind([1, ns(100) + BigInt(i) * 100_000_000n, new Uint8Array(5000).fill(i)]).stepReset();
  }
  insert.bind([2, ns(101), new Uint8Array([1])]).stepReset();
  // 10,000 rows from 120 s to 130 s: several backfill pages without another topic
  for (let i = 0; i < 10_000; i++) {
    insert.bind([3, ns(120) + BigInt(i) * 1_000_000n, new Uint8Array([3])]).stepReset();
  }
  insert.bind([2, ns(150), new Uint8Array([2])]).stepReset();
  // /tied's only row, then 4,097 /dense rows at the same time: more than one backfill page
  insert.bind([4, ns(99), new Uint8Array([4])]).stepReset();
  for (let i = 0; i < 4097; i++) {
    insert.bind([3, ns(99), new Uint8Array([3])]).stepReset();
  }
  if (lateMessage === true) {
    insert.bind([2, ns(170), new Uint8Array([3])]).stepReset();
  }
  insert.finalize();
  db.exec("COMMIT");
  if (metadata != undefined) {
    db.exec(
      "CREATE TABLE metadata(id INTEGER PRIMARY KEY, metadata_version INTEGER, metadata TEXT)",
    );
    db.exec({
      sql: "INSERT INTO metadata VALUES (1, 9, 'unfinished'), (2, 9, ?)",
      bind: [metadata],
    });
  }
  const bytes = sqlite.capi.sqlite3_js_db_export(db);
  db.close();
  return bytes;
}

const metadata = `
storage_identifier: sqlite3
relative_file_paths: [test.db3]
starting_time: {nanoseconds_since_epoch: 99000000000}
duration: {nanoseconds: 101000000000}
message_count: 15101
topics_with_message_count:
  - {topic_metadata: {name: /fast}, message_count: 1001}
  - {topic_metadata: {name: /rare}, message_count: 2}
  - {topic_metadata: {name: /dense}, message_count: 14097}
  - {topic_metadata: {name: /tied}, message_count: 1}
  - {topic_metadata: {name: /empty}, message_count: 0}
`;

describe("RosDb3IterableSource", () => {
  let db3: Uint8Array<ArrayBuffer>;

  beforeAll(async () => {
    db3 = await makeDb3();
  });

  const sources: RosDb3IterableSource[] = [];
  afterEach(async () => {
    for (const source of sources.splice(0)) {
      await source.terminate();
    }
  });

  async function open() {
    const source = new RosDb3IterableSource([new BytesFile(db3)]);
    const init = await source.initialize();
    sources.push(source);
    return { source, init };
  }

  it("opens a remote file without reading all of it, and says when it can't be read", async () => {
    vi.spyOn(BrowserHttpReader.prototype, "open").mockResolvedValue({ size: db3.byteLength });
    const file = await RemoteFile.open("https://example.com/a.db3");
    const scan = vi.spyOn(SqliteRosDb3.prototype, "messageCounts");
    let isLost = false;
    vi.spyOn(file, "read").mockImplementation((start, end) => {
      if (isLost) {
        file.error = new Error("The connection was lost");
        throw file.error;
      }
      return db3.slice(start, end).buffer;
    });
    const source = new RosDb3IterableSource([file]);
    sources.push(source);
    const { topics, topicStats } = await source.initialize();
    expect(topics.map(({ name }) => name)).toContain("/fast");
    expect(topicStats.size).toBe(0);
    expect(scan).not.toHaveBeenCalled();

    isLost = true;
    const messages = source.messageIterator({ topics: new Map([["/fast", { topic: "/fast" }]]) });
    const readAll = async () => {
      while ((await messages.next()).done !== true) {
        // Until it fails
      }
    };
    await expect(readAll()).rejects.toThrow("The connection was lost");
    // SQLite's own report
    vi.mocked(console.warn).mockClear();
  });

  it("searches a file only once for a topic's last message", async () => {
    const { source } = await open();
    const pages = vi.spyOn(SqliteRosDb3.prototype, "backfillPage");
    const rareAt = async (sec: number) => {
      const topics = new Map([["/rare", { topic: "/rare" }]]);
      const [message] = await source.getBackfillMessages({ topics, time: { sec, nsec: 0 } });
      // As the worker does with it
      structuredClone(message, { transfer: message ? [message.message.buffer] : [] });
      return message?.receiveTime.sec;
    };
    await expect(rareAt(149)).resolves.toBe(101);
    const searched = pages.mock.calls.length;
    await expect(rareAt(140)).resolves.toBe(101);
    expect(pages).toHaveBeenCalledTimes(searched);
    await expect(rareAt(160)).resolves.toBe(150);
    await expect(rareAt(120)).resolves.toBe(101);
    await expect(rareAt(100)).resolves.toBeUndefined();
  });

  it("stops searching a remote file after a while, without believing the topic is empty", async () => {
    vi.spyOn(BrowserHttpReader.prototype, "open").mockResolvedValue({ size: db3.byteLength });
    const file = await RemoteFile.open("https://example.com/a.db3");
    vi.spyOn(file, "read").mockImplementation((start, end) => db3.slice(start, end).buffer);
    const source = new RosDb3IterableSource([file]);
    sources.push(source);
    await source.initialize();
    const args = {
      topics: new Map([["/tied", { topic: "/tied" }]]),
      time: { sec: 149, nsec: 0 },
    };
    const now = vi.spyOn(Date, "now");
    let time = 0;
    now.mockImplementation(() => (time += 1000));
    await expect(source.getBackfillMessages(args)).resolves.toEqual([]);
    now.mockRestore();
    await expect(source.getBackfillMessages(args)).resolves.toHaveLength(1);
  });

  it("reads every remote file, also when the search in the first one takes too long", async () => {
    vi.spyOn(BrowserHttpReader.prototype, "open").mockResolvedValue({ size: db3.byteLength });
    const files = await Promise.all(
      ["1", "2"].map(async (name) => await RemoteFile.open(`https://example.com/${name}.db3`)),
    );
    vi.spyOn(RemoteFile.prototype, "read").mockImplementation(
      (start, end) => db3.slice(start, end).buffer,
    );
    const source = new RosDb3IterableSource(files);
    sources.push(source);
    await source.initialize();
    const pages = vi.spyOn(SqliteRosDb3.prototype, "backfillPage");
    let time = 0;
    vi.spyOn(Date, "now").mockImplementation(() => (time += 1000));
    await source.getBackfillMessages({
      topics: new Map([["/empty", { topic: "/empty" }]]),
      time: { sec: 149, nsec: 0 },
    });
    expect(new Set(pages.mock.contexts).size).toBe(2);
  });

  it("uses the latest embedded topic counts without scanning messages", async () => {
    const scan = vi.spyOn(SqliteRosDb3.prototype, "messageCounts");
    const source = new RosDb3IterableSource([new BytesFile(await makeDb3({ metadata }))]);
    sources.push(source);
    const init = await source.initialize();
    expect(init.topicStats.get("/rare")).toEqual({ numMessages: 2 });
    expect(scan).not.toHaveBeenCalled();

    const backfill = await source.getBackfillMessages({
      topics: new Map([["/rare", { topic: "/rare" }]]),
      time: { sec: 180, nsec: 0 },
    });
    expect(backfill.map((message) => message.receiveTime)).toEqual([{ sec: 150, nsec: 0 }]);
  });

  it("reuses an empty backfill prefix without skipping newer messages", async () => {
    const source = new RosDb3IterableSource([new BytesFile(await makeDb3({ metadata }))]);
    sources.push(source);
    await source.initialize();
    const pages = vi.spyOn(SqliteRosDb3.prototype, "backfillPage");
    const empty = new Map([["/empty", { topic: "/empty" }]]);
    await expect(
      source.getBackfillMessages({ topics: empty, time: { sec: 200, nsec: 0 } }),
    ).resolves.toEqual([]);
    expect(pages).toHaveBeenCalled();
    pages.mockClear();
    await expect(
      source.getBackfillMessages({ topics: empty, time: { sec: 160, nsec: 0 } }),
    ).resolves.toEqual([]);
    expect(pages).not.toHaveBeenCalled();

    const rare = new Map([["/rare", { topic: "/rare" }]]);
    await expect(
      source.getBackfillMessages({ topics: rare, time: { sec: 100, nsec: 0 } }),
    ).resolves.toEqual([]);
    const later = await source.getBackfillMessages({ topics: rare, time: { sec: 180, nsec: 0 } });
    expect(later.map((message) => message.receiveTime)).toEqual([{ sec: 150, nsec: 0 }]);
  });

  it("rejects stale counts after an append within the existing time range", async () => {
    const source = new RosDb3IterableSource([
      new BytesFile(await makeDb3({ metadata, lateMessage: true })),
    ]);
    sources.push(source);
    const scan = vi.spyOn(SqliteRosDb3.prototype, "messageCounts");
    const init = await source.initialize();
    expect(scan).toHaveBeenCalledOnce();
    expect(init.topicStats.get("/rare")).toEqual({ numMessages: 3 });
  });

  it("backfills real messages even if embedded counts say a topic is empty", async () => {
    const inaccurate = metadata
      .replace("{name: /rare}, message_count: 2", "{name: /rare}, message_count: 0")
      .replace("{name: /dense}, message_count: 14097", "{name: /dense}, message_count: 14099");
    const source = new RosDb3IterableSource([
      new BytesFile(await makeDb3({ metadata: inaccurate })),
    ]);
    sources.push(source);
    const scan = vi.spyOn(SqliteRosDb3.prototype, "messageCounts");
    await source.initialize();
    expect(scan).not.toHaveBeenCalled();

    const backfill = await source.getBackfillMessages({
      topics: new Map([["/rare", { topic: "/rare" }]]),
      time: { sec: 180, nsec: 0 },
    });
    expect(backfill.map((message) => message.receiveTime)).toEqual([{ sec: 150, nsec: 0 }]);
  });

  it.each([
    ["malformed", "not [a valid yaml document"],
    ["stale", metadata.replace("101000000000", "99000000000")],
    ["split-wide", metadata.replace("[test.db3]", "[first.db3, test.db3]")],
  ])("scans messages when embedded metadata is %s", async (_case, text) => {
    const source = new RosDb3IterableSource([new BytesFile(await makeDb3({ metadata: text }))]);
    sources.push(source);
    const scan = vi.spyOn(SqliteRosDb3.prototype, "messageCounts");
    const init = await source.initialize();
    expect(init.topicStats.get("/rare")).toEqual({ numMessages: 2 });
    expect(scan).toHaveBeenCalledOnce();
  });

  it("reads every message", async () => {
    const { source, init } = await open();
    expect(init.topicStats.get("/fast")?.numMessages).toBe(1001);
    const topics = new Map([
      ["/fast", { topic: "/fast" }],
      ["/rare", { topic: "/rare" }],
    ]);
    let count = 0;
    for await (const result of source.messageIterator({ topics })) {
      if (result.type === "message-event") {
        count++;
      }
    }
    expect(count).toBe(1003);
  });

  it("backfills the latest message at or before the time per topic", async () => {
    const { source } = await open();
    const messages = await source.getBackfillMessages({
      topics: new Map([
        ["/fast", { topic: "/fast" }],
        ["/rare", { topic: "/rare" }],
      ]),
      time: { sec: 180, nsec: 0 },
    });
    expect(messages.map((m) => [m.topic, m.receiveTime])).toEqual([
      ["/rare", { sec: 150, nsec: 0 }],
      ["/fast", { sec: 180, nsec: 0 }],
    ]);

    const before = await source.getBackfillMessages({
      topics: new Map([["/rare", { topic: "/rare" }]]),
      time: { sec: 149, nsec: 999_999_999 },
    });
    expect(before.map((m) => m.receiveTime)).toEqual([{ sec: 101, nsec: 0 }]);

    const none = await source.getBackfillMessages({
      topics: new Map([["/rare", { topic: "/rare" }]]),
      time: { sec: 100, nsec: 0 },
    });
    expect(none).toEqual([]);
  });

  it("pages a backfill by rows and stops when the seek is superseded", async () => {
    const { source } = await open();
    const realSetTimeout = globalThis.setTimeout;
    let yields = 0;
    let abortAt = Infinity;
    const abort = new AbortController();
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      if (++yields === abortAt) {
        abort.abort();
      }
      return realSetTimeout(fn, ms);
    }) as typeof setTimeout);
    // 10,000 /dense rows lie between 135 s and /rare's message at 101 s
    const args = {
      topics: new Map([["/rare", { topic: "/rare" }]]),
      time: { sec: 135, nsec: 0 },
    };

    const messages = await source.getBackfillMessages(args);
    expect(messages.map((m) => m.receiveTime)).toEqual([{ sec: 101, nsec: 0 }]);
    // Pages without a match still yield to the worker
    expect(yields).toBeGreaterThanOrEqual(3);

    // The first source remembers the message
    const { source: other } = await open();
    yields = 0;
    abortAt = 2;
    await expect(
      other.getBackfillMessages({ ...args, abortSignal: abort.signal }),
    ).rejects.toThrow();
  });

  it("bounds each backfill page by rows, matching or not", async () => {
    const db = new SqliteRosDb3(new BytesFile(db3));
    await db.open();
    // The 100 rows back from 135 s (51 /fast, 49 /dense) hold no /rare: the page ends anyway
    const page = db.backfillPage({ timestamp: ns(135) }, ["/rare"], 100);
    expect(page.found).toEqual([]);
    expect(page.next?.timestamp).toBe(129_951_000_000n);
    await db.close();
  });

  it("doesn't skip rows tied at a backfill page boundary", async () => {
    const { source } = await open();
    const messages = await source.getBackfillMessages({
      topics: new Map([["/tied", { topic: "/tied" }]]),
      time: { sec: 99, nsec: 0 },
    });
    expect(messages.map((m) => m.receiveTime)).toEqual([{ sec: 99, nsec: 0 }]);
  });

  it("only scans the files of a split recording that have the topic", async () => {
    const sqlite = await initSqlite();
    const other = new sqlite.oo1.DB();
    other.exec(`
      ${DB3_SCHEMA}
      INSERT INTO topics VALUES (2, '/fast', 'std_msgs/msg/String', 'cdr', '[]');
      INSERT INTO messages VALUES (1, 2, ${ns(1_700_000_000) + 1n}, x'CAFE');
    `);
    const source = new RosDb3IterableSource([
      new BytesFile(db3),
      new BytesFile(sqlite.capi.sqlite3_js_db_export(other)),
    ]);
    other.close();
    const init = await source.initialize();
    expect(init.topicStats.get("/fast")?.numMessages).toBe(1002);
    expect(init.end).toEqual({ sec: 1_700_000_000, nsec: 1 });
    const topics = new Map([["/fast", { topic: "/fast" }]]);
    let count = 0;
    let last;
    for await (const message of source.messageIterator({ topics })) {
      count++;
      last = message;
    }
    expect(count).toBe(1002);
    expect(last).toMatchObject({
      type: "message-event",
      msgEvent: {
        topic: "/fast",
        receiveTime: { sec: 1_700_000_000, nsec: 1 },
        message: new Uint8Array([0xca, 0xfe]),
      },
    });

    const pages = vi.spyOn(SqliteRosDb3.prototype, "backfillPage");
    const messages = await source.getBackfillMessages({
      topics: new Map([["/rare", { topic: "/rare" }]]),
      time: { sec: 400, nsec: 0 },
    });
    expect(messages.map((m) => m.receiveTime)).toEqual([{ sec: 150, nsec: 0 }]);
    // All pages came from the first file
    expect(new Set(pages.mock.contexts).size).toBe(1);
    await source.terminate();
  });

  describe("split recordings", () => {
    async function makePart(sql: string): Promise<File> {
      const sqlite = await initSqlite();
      const db = new sqlite.oo1.DB();
      db.exec(DB3_SCHEMA + sql);
      const file = new BytesFile(sqlite.capi.sqlite3_js_db_export(db));
      db.close();
      return file;
    }
    const topicRow = (id: number, name: string) =>
      `INSERT INTO topics VALUES (${id}, '${name}', 'std_msgs/msg/String', 'cdr', '[]');`;
    const messageRow = (id: number, topicId: number, sec: number) =>
      `INSERT INTO messages VALUES (${id}, ${topicId}, ${ns(sec)}, x'CAFE');`;

    it("plays files in time order, whatever order they were selected in", async () => {
      const source = new RosDb3IterableSource([
        await makePart(topicRow(1, "/a") + messageRow(1, 1, 30) + messageRow(2, 1, 40)),
        await makePart(topicRow(1, "/a") + messageRow(1, 1, 10) + messageRow(2, 1, 35)),
      ]);
      sources.push(source);
      await source.initialize();
      const times = [];
      for await (const result of source.messageIterator({
        topics: new Map([["/a", { topic: "/a" }]]),
      })) {
        times.push(result.type === "message-event" ? result.msgEvent.receiveTime.sec : undefined);
      }
      expect(times).toEqual([10, 30, 35, 40]);
    });

    it("ends playback and backfill on the same one of several messages at the same time", async () => {
      const row = (id: number, sec: number, data: string) =>
        `INSERT INTO messages VALUES (${id}, 1, ${ns(sec)}, x'${data}');`;
      const source = new RosDb3IterableSource([
        await makePart(topicRow(1, "/a") + row(1, 10, "01") + row(2, 20, "02")),
        await makePart(topicRow(1, "/a") + row(1, 20, "03")),
      ]);
      sources.push(source);
      await source.initialize();
      const topics = new Map([["/a", { topic: "/a" }]]);
      const played = [];
      for await (const result of source.messageIterator({ topics })) {
        played.push(result.type === "message-event" ? result.msgEvent.message[0] : undefined);
      }
      expect(played).toEqual([1, 2, 3]);
      const last = await source.getBackfillMessages({ topics, time: { sec: 20, nsec: 0 } });
      expect(last.map(({ message }) => message[0])).toEqual([3]);
    });

    it("lists topics that start in a later file and ignores an empty file's times", async () => {
      const source = new RosDb3IterableSource([
        await makePart(topicRow(1, "/a") + messageRow(1, 1, 10)),
        await makePart(topicRow(1, "/a") + topicRow(2, "/late") + messageRow(1, 2, 20)),
        await makePart(topicRow(1, "/a")),
      ]);
      sources.push(source);
      const init = await source.initialize();
      expect(init.topics.map((topic) => topic.name)).toEqual(["/a", "/late"]);
      expect([init.start.sec, init.end.sec]).toEqual([10, 20]);
    });

    it("plays remote files in time order without counting their messages", async () => {
      const parts = [
        await makePart(topicRow(1, "/a") + topicRow(2, "/late") + messageRow(1, 2, 30)),
        await makePart(topicRow(1, "/a") + messageRow(1, 1, 10) + messageRow(2, 1, 40)),
        await makePart(topicRow(1, "/a")),
      ];
      const files = await Promise.all(
        parts.map(async (part, i) => {
          const bytes = new Uint8Array(await part.arrayBuffer());
          vi.spyOn(BrowserHttpReader.prototype, "open").mockResolvedValue({ size: part.size });
          const file = await RemoteFile.open(`https://example.com/${i}.db3`);
          vi.spyOn(file, "read").mockImplementation((start, end) => bytes.slice(start, end).buffer);
          return file;
        }),
      );
      const scan = vi.spyOn(SqliteRosDb3.prototype, "messageCounts");
      const source = new RosDb3IterableSource(files);
      sources.push(source);
      const init = await source.initialize();
      expect(init.topics.map((topic) => topic.name)).toEqual(["/a", "/late"]);
      expect([init.start.sec, init.end.sec]).toEqual([10, 40]);
      expect(scan).not.toHaveBeenCalled();

      const topics = new Map(["/a", "/late"].map((topic) => [topic, { topic }]));
      const times = [];
      for await (const result of source.messageIterator({ topics })) {
        times.push(result.type === "message-event" ? result.msgEvent.receiveTime.sec : undefined);
      }
      expect(times).toEqual([10, 30, 40]);
      const last = await source.getBackfillMessages({ topics, time: { sec: 35, nsec: 0 } });
      expect(last.map(({ topic, receiveTime }) => [topic, receiveTime.sec])).toEqual([
        ["/a", 10],
        ["/late", 30],
      ]);
    });

    it("opens a recording with unreadable QoS profiles", async () => {
      const topic = topicRow(1, "/a").replace("[]", "- history: [");
      const source = new RosDb3IterableSource([await makePart(topic + messageRow(1, 1, 10))]);
      sources.push(source);
      expect((await source.initialize()).topics).toHaveLength(1);
    });
  });

  it("closes all split file handles after initialization fails", async () => {
    const badFile = new BytesFile(new Uint8Array(4096));
    const source = new RosDb3IterableSource([new BytesFile(db3), badFile]);
    const close = vi.spyOn(SqliteRosDb3.prototype, "close");
    await expect(source.initialize()).rejects.toThrow(/not a database/);
    expect(close).toHaveBeenCalledTimes(2);
    close.mockRestore();
  });

  it("closes an empty recording", async () => {
    const sqlite = await initSqlite();
    const empty = new sqlite.oo1.DB();
    empty.exec(DB3_SCHEMA);
    const source = new RosDb3IterableSource([
      new BytesFile(sqlite.capi.sqlite3_js_db_export(empty)),
    ]);
    empty.close();
    const close = vi.spyOn(SqliteRosDb3.prototype, "close");
    await expect(source.initialize()).rejects.toThrow("Bag contains no messages");
    expect(close).toHaveBeenCalledTimes(1);
    close.mockRestore();
  });

  it("reads the file in blocks", async () => {
    const { source } = await open();
    fileReads = 0;
    const topics = new Map([["/fast", { topic: "/fast" }]]);
    let count = 0;
    for await (const result of source.messageIterator({ topics })) {
      count += result.type === "message-event" ? 1 : 0;
    }
    expect(count).toBe(1001);
    // ~5 MB of messages in 1 MiB reads (some blocks evicted and re-read at most once more)
    expect(fileReads).toBeLessThanOrEqual(2 * Math.ceil(db3.byteLength / BLOCK_SIZE));
  });
});

describe("BlockCachedFile", () => {
  it("returns the bytes of reads that span blocks", () => {
    const bytes = new Uint8Array(3 * BLOCK_SIZE + 10).map((_, i) => i % 251);
    const file = new BlockCachedFile(new BytesFile(bytes));
    const read = (start: number, end: number) => {
      const buffer = new Uint8Array(end - start);
      return buffer.subarray(0, file.readInto(buffer, start));
    };

    expect(read(BLOCK_SIZE - 5, BLOCK_SIZE + 5)).toEqual(
      bytes.slice(BLOCK_SIZE - 5, BLOCK_SIZE + 5),
    );
    expect(read(3 * BLOCK_SIZE, 3 * BLOCK_SIZE + 100)).toEqual(bytes.slice(3 * BLOCK_SIZE));
    expect(read(0, 3 * BLOCK_SIZE + 10)).toEqual(bytes);
    expect(file.size).toBe(bytes.byteLength);
  });

  it("reads each block from the file once", () => {
    const file = new BlockCachedFile(new BytesFile(new Uint8Array(2 * BLOCK_SIZE)));
    const page = new Uint8Array(4096);
    fileReads = 0;
    for (let offset = 0; offset < 2 * BLOCK_SIZE; offset += 4096) {
      file.readInto(page, offset);
    }
    expect(fileReads).toBe(2);
  });

  it("reads each block once when many files are read in turn, at two places each", () => {
    const files = Array.from(
      { length: 16 },
      () => new BlockCachedFile(new BytesFile(new Uint8Array(2 * BLOCK_SIZE))),
    );
    const page = new Uint8Array(4096);
    fileReads = 0;
    for (let offset = 0; offset < 10 * page.byteLength; offset += page.byteLength) {
      for (const file of files) {
        file.readInto(page, offset);
        file.readInto(page, BLOCK_SIZE + offset);
      }
    }
    expect(fileReads).toBe(32);
  });
});
