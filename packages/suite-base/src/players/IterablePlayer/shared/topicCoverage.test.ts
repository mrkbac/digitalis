// SPDX-License-Identifier: MPL-2.0

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { BlobReadable, McapIndexedReader, McapWriter, TempBuffer } from "@digitalis/mcap-core";
import { loadDecompressHandlers } from "@digitalis/mcap-support";

import { BagIterableSource } from "../BagIterableSource";
import type { ISerializedIterableSource } from "../IIterableSource";
import { McapIndexedIterableSource } from "../Mcap/McapIndexedIterableSource";
import { McapIterableSource } from "../Mcap/McapIterableSource";
import { McapUnindexedIterableSource } from "../Mcap/McapUnindexedIterableSource";
import { MultiIterableSource } from "./MultiIterableSource";
import { findGaps, spansOfTimes } from "./topicCoverage";

/** 100 s: /other all along, /camera at 10 Hz but not from 40 to 48 s, /slow each second */
const TIMES: Record<string, number[]> = {
  "/other": Array.from({ length: 2001 }, (_, i) => i / 20),
  "/camera": Array.from({ length: 1001 }, (_, i) => i / 10).filter((t) => t <= 40 || t >= 48),
  "/slow": Array.from({ length: 101 }, (_, i) => i),
  "/rare": [20, 50, 50.1],
};
const RANGE = { start: 0, end: 100, resolution: 0.05 };

async function record(
  options: Partial<ConstructorParameters<typeof McapWriter>[0]>,
  [from, to] = [0, 100],
  topics = Object.keys(TIMES),
): Promise<File> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, ...options });
  await writer.start({ library: "", profile: "" });
  const messages: { channelId: number; time: number }[] = [];
  for (const topic of topics) {
    const channelId = await writer.registerChannel({
      messageEncoding: "json",
      schemaId: 0,
      metadata: new Map(),
      topic,
    });
    for (const time of TIMES[topic]!) {
      if (time >= from && time < to) {
        messages.push({ channelId, time });
      }
    }
  }
  messages.sort((a, b) => a.time - b.time);
  for (const [sequence, { channelId, time }] of messages.entries()) {
    const logTime = BigInt(Math.round(time * 1e9));
    const data = new Uint8Array(100);
    await writer.addMessage({ channelId, sequence, logTime, publishTime: logTime, data });
  }
  await writer.end();
  return new File([buffer.get().slice()], "example.mcap");
}

async function gapsOf(source: ISerializedIterableSource, topic: string) {
  const spans = await source.getTopicCoverage?.({ topic, resolution: RANGE.resolution });
  return spans && findGaps(spans, RANGE).map(({ start, end }) => [start, end]);
}

const EXPECTED = {
  "/other": [],
  "/camera": [[40, 48]],
  "/slow": [],
  "/rare": [
    [0, 20],
    [20, 50],
    [50.1, 100],
  ],
};

describe("getTopicCoverage", () => {
  it.each([
    ["one chunk", {}],
    ["chunks of some seconds", { chunkSize: 8000 }],
    ["a chunk per message", { chunkSize: 1 }],
  ])("finds the gaps of an MCAP file with %s, without reading messages", async (_name, options) => {
    const file = await record(options);
    const blob = new BlobReadable(file);
    let bytes = 0;
    const reader = await McapIndexedReader.Initialize({
      readable: {
        size: async () => await blob.size(),
        read: async (offset, size) => {
          bytes += Number(size);
          return await blob.read(offset, size);
        },
      },
      decompressHandlers: await loadDecompressHandlers(),
    });
    const source = new McapIndexedIterableSource(reader);
    await source.initialize();
    bytes = 0;
    for (const [topic, gaps] of Object.entries(EXPECTED)) {
      await expect(gapsOf(source, topic)).resolves.toEqual(gaps);
    }
    // 16 bytes per message and 15 per index
    expect(bytes).toBeLessThan(file.size / 4);
  });

  it("goes by chunk where the message index is damaged", async () => {
    const file = await record({ chunkSize: 8000 });
    const blob = new BlobReadable(file);
    const reader = await McapIndexedReader.Initialize({ readable: blob });
    const source = new McapIndexedIterableSource(reader);
    await source.initialize();
    vi.spyOn(blob, "read").mockImplementation(
      async (_offset, size) => new Uint8Array(Number(size)),
    );

    const gaps = await gapsOf(source, "/camera");

    expect(gaps).toHaveLength(1);
    const [start, end] = gaps![0]!;
    // The chunks are about 2 s long
    expect(start).toBeGreaterThanOrEqual(40);
    expect(start).toBeLessThan(43);
    expect(end).toBeGreaterThan(45);
    expect(end).toBeLessThanOrEqual(48);
  });

  it("requests only long chunks' indexes of a remote file", async () => {
    const file = await record({ chunkSize: 8000 });
    const reader = await McapIndexedReader.Initialize({
      readable: new BlobReadable(file),
    });
    const prefetch = vi.fn();
    const source = new McapIndexedIterableSource(reader, { prefetch });
    await source.initialize();

    await source.getTopicCoverage({ topic: "/camera", resolution: 1 });
    expect(prefetch).not.toHaveBeenCalled();
    await expect(gapsOf(source, "/camera")).resolves.toEqual(EXPECTED["/camera"]);
    expect(prefetch).toHaveBeenCalled();
  });

  it("finds a pause inside a remote chunk that is longer than the others", async () => {
    // /camera fills the chunks, so the one around its pause takes much longer
    const file = await record({ chunkSize: 2600 }, [0, 100], ["/camera", "/slow"]);
    const reader = await McapIndexedReader.Initialize({ readable: new BlobReadable(file) });
    const source = new McapIndexedIterableSource(reader, { prefetch: vi.fn() });
    await source.initialize();
    const readLogTimes = vi.spyOn(reader, "readLogTimes");

    const spans = await source.getTopicCoverage({ topic: "/camera", resolution: 1 });

    expect(spans).toHaveLength(2);
    expect(readLogTimes.mock.calls.length).toBeLessThan(10);
  });

  it("reads nothing where the index was rebuilt, as its chunks would have to be read", async () => {
    const whole = await record({ chunkSize: 8000, useStatistics: false });
    // Cut off in the summary or before: the index comes from a scan
    const file = new File([whole.slice(0, whole.size * 0.9)], "cut.mcap");
    const source = new McapIterableSource({ type: "file", file });
    await source.initialize();
    while (await source.waitForUpdate()) {
      // Until the whole file is indexed
    }
    const read = vi.spyOn(BlobReadable.prototype, "read");

    const spans = await source.getTopicCoverage({ topic: "/camera", resolution: 0.05 });

    expect(spans?.length).toBeGreaterThan(1);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    await source.terminate();
  });

  it("stops when cancelled, and doesn't know for topics that the files don't have", async () => {
    const abort = new AbortController();
    abort.abort();
    const files = [await record({ chunkSize: 8000 }), await record({ chunkSize: 8000 })];
    const source = new MultiIterableSource({ type: "files", files }, McapIterableSource);
    await source.initialize();
    const read = vi.spyOn(BlobReadable.prototype, "read");
    const args = { topic: "/camera", resolution: 0.05 };
    await expect(
      source.getTopicCoverage({ ...args, abort: abort.signal }),
    ).resolves.toBeUndefined();
    await expect(
      source.getTopicCoverage({ ...args, topic: "/camera_alias" }),
    ).resolves.toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    await source.terminate();
  });

  it("doesn't know for chunks without a list of their topics", async () => {
    const file = await record({ useMessageIndex: false });
    const reader = await McapIndexedReader.Initialize({
      readable: new BlobReadable(file),
    });
    const source = new McapIndexedIterableSource(reader);
    await source.initialize();
    await expect(gapsOf(source, "/camera")).resolves.toBeUndefined();
  });

  it("finds the gaps of a file without an index", async () => {
    const file = await record({ useChunks: false });
    const source = new McapUnindexedIterableSource({
      readable: new BlobReadable(file),
    });
    await source.initialize();
    for (const [topic, gaps] of Object.entries(EXPECTED)) {
      await expect(gapsOf(source, topic)).resolves.toEqual(gaps);
    }
  });

  it("finds the gaps over the files of a split recording", async () => {
    const files = await Promise.all(
      [0, 15, 30, 45, 60, 75, 90].map(
        async (from) => await record({}, [from, from === 90 ? 101 : from + 15]),
      ),
    );
    const source = new MultiIterableSource({ type: "files", files }, McapIterableSource);
    await source.initialize();
    for (const [topic, gaps] of Object.entries(EXPECTED)) {
      await expect(gapsOf(source, topic)).resolves.toEqual(gaps);
    }
    await source.terminate();
  });

  it("covers every message of a bag file", async () => {
    const bytes = await readFile(join(import.meta.dirname, "../../../test/fixtures/example.bag"));
    const source = new BagIterableSource({ type: "file", file: new File([bytes], "a.bag") });
    const { topics, topicStats } = await source.initialize();
    for (const { name } of topics) {
      const spans = await source.getTopicCoverage({ topic: name, resolution: 0 });
      const times: number[] = [];
      for await (const result of source.messageIterator({
        topics: new Map([[name, { topic: name }]]),
      })) {
        if (result.type === "message-event") {
          const { sec, nsec } = result.msgEvent.receiveTime;
          times.push(sec + nsec / 1e9);
        }
      }
      expect(times.length).toBe(topicStats.get(name)?.numMessages);
      const isCovered = (t: number) =>
        spans!.some(({ start, end }) => start - 1e-6 <= t && t <= end + 1e-6);
      expect(times.every(isCovered)).toBe(true);
    }
  });
});

describe("findGaps", () => {
  const gaps = (times: number[]) => findGaps(spansOfTimes(times, RANGE.resolution), RANGE);

  it("keeps regular messages apart that are far apart on the timeline", () => {
    expect(gaps([0, 25, 50, 75, 100])).toHaveLength(4);
  });

  it("shows pauses between bursts, and one gap without messages", () => {
    const burst = (at: number) => Array.from({ length: 50 }, (_, i) => at + i / 50);
    expect(gaps([...burst(10), ...burst(11.5)]).map(({ start }) => start)).toEqual([
      0, 10.98, 12.48,
    ]);
    expect(gaps([])).toEqual([{ start: 0, end: 100 }]);
  });
});
