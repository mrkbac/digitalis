// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";

import { McapIndexedReader, McapWriter, TempBuffer } from "@digitalis/mcap-core";
import { loadDecompressHandlers } from "@digitalis/mcap-support";
import { DeserializingIterableSource } from "@digitalis/suite-base/players/IterablePlayer/DeserializingIterableSource";
import { McapIndexedIterableSource } from "@digitalis/suite-base/players/IterablePlayer/Mcap/McapIndexedIterableSource";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { type FileReader, LiveRecordingFiles, openGrowing } from "./liveRecordingFiles";

const SEC = 1_000_000_000n;

/** `value` is the message as written (JSON). */
type Message = { topic: string; sec: number; value: object };

/** A recording written like the live recorder writes: large chunks, cut where `cuts` says. */
async function record(
  messages: Message[],
  { cuts = [] as number[], end = true } = {},
): Promise<{ buffer: TempBuffer; writer: McapWriter; add: (msgs: Message[]) => Promise<void> }> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 1024 * 1024 });
  await writer.start({ library: "", profile: "" });
  const schemaId = await writer.registerSchema({
    name: "example",
    encoding: "jsonschema",
    data: new TextEncoder().encode(JSON.stringify({ type: "object" })),
  });
  const channels = new Map<string, number>();
  let sequence = 0;
  const add = async (msgs: Message[]) => {
    for (const msg of msgs) {
      let channelId = channels.get(msg.topic);
      if (channelId == undefined) {
        channelId = await writer.registerChannel({
          topic: msg.topic,
          messageEncoding: "json",
          schemaId,
          metadata: new Map(),
        });
        channels.set(msg.topic, channelId);
      }
      if (cuts.includes(msg.sec)) {
        await writer.flushChunk();
      }
      const time = BigInt(Math.round(msg.sec * 1e9));
      await writer.addMessage({
        channelId,
        sequence: sequence++,
        logTime: time,
        publishTime: time,
        data: new TextEncoder().encode(JSON.stringify(msg.value)),
      });
    }
  };
  await add(messages);
  if (end) {
    await writer.end();
  }
  return { buffer, writer, add };
}

async function finished(buffer: TempBuffer): Promise<FileReader> {
  const reader = await McapIndexedReader.Initialize({
    readable: buffer,
    decompressHandlers: await loadDecompressHandlers(),
  });
  const source = new DeserializingIterableSource(new McapIndexedIterableSource(reader));
  await source.initialize();
  return { source };
}

const summary = (msgs: MessageEvent[]) =>
  msgs.map((msg) => `${msg.topic}@${toSec(msg.receiveTime)}`);

describe("LiveRecordingFiles", () => {
  it("backfills a slow topic from an older chunk than the one spanning the seek time", async () => {
    // Given a chunk [4, 9] that has /slow only after the seek time, and an older chunk with it
    const messages: Message[] = [{ topic: "/slow", sec: 1, value: { v: "old" } }];
    for (let sec = 0; sec <= 9; sec++) {
      messages.push({ topic: "/fast", sec, value: { v: sec } });
    }
    messages.push({ topic: "/slow", sec: 8, value: { v: "new" } });
    messages.sort((a, b) => a.sec - b.sec);
    const { buffer } = await record(messages, { cuts: [4] });
    const files = new LiveRecordingFiles(async () => await finished(buffer));
    files.files.push({ name: "example.mcap", startNs: 0n });

    // When seeking to 5 s
    const state = await files.backfill(5n * SEC, ["/slow", "/fast"], {});

    // Then each topic has its last message at or before 5 s
    expect(summary(state)).toEqual(["/slow@1", "/fast@5"]);
    expect(state[0]!.message).toEqual({ v: "old" });
  });

  it("walks back for each known transform frame", async () => {
    // Given frame "a" sent once at 1 s and frame "b" every second after, over several chunks
    const tf = (frame: string) => ({ transforms: [{ child_frame_id: frame }] });
    const { buffer } = await record(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((sec) => ({
        topic: "/tf",
        sec,
        value: tf(sec === 1 ? "a" : "b"),
      })),
      { cuts: [3, 6] },
    );
    const files = new LiveRecordingFiles(async () => await finished(buffer));
    files.files.push({ name: "example.mcap", startNs: SEC });

    // When seeking to 9 s, knowing both frames
    const state = await files.backfill(9n * SEC, ["/tf"], { "/tf": ["a", "b"] });

    // Then both frames have their last transform
    expect(summary(state)).toEqual(["/tf@1", "/tf@9"]);
  });

  it("reads ranges across files in pages without losing or repeating messages", async () => {
    // Given two files, with several messages at the same time
    const first = await record(
      [0, 1, 1, 1, 2].map((sec, i) => ({ topic: "/a", sec, value: { v: i } })),
      { cuts: [1, 2] },
    );
    const second = await record(
      [5, 6, 6, 7].map((sec, i) => ({ topic: "/a", sec, value: { v: 10 + i } })),
    );
    const buffers = new Map([
      ["one.mcap", first.buffer],
      ["two.mcap", second.buffer],
    ]);
    const files = new LiveRecordingFiles(async (file) => await finished(buffers.get(file.name)!));
    files.files.push({ name: "one.mcap", startNs: 0n }, { name: "two.mcap", startNs: 5n * SEC });

    // When reading in pages of about one message
    const values: unknown[] = [];
    let next;
    let pages = 0;
    do {
      const page = await files.read(0n, 10n * SEC, ["/a"], 1, next);
      values.push(...page.messages.map((msg) => (msg.message as { v: unknown }).v));
      next = page.next;
      pages++;
    } while (next);

    // Then every message comes once, in order
    expect(values).toEqual([0, 1, 2, 3, 4, 10, 11, 12, 13]);
    expect(pages).toBeGreaterThan(5);
  });

  it.each([1, 4 * 1024 * 1024])(
    "reads messages received at the same time on both sides of a file change (%i byte pages)",
    async (pageBytes) => {
      const parts = [
        await record([0, 1, 1].map((sec, i) => ({ topic: "/a", sec, value: { v: i } }))),
        await record([1, 1, 1].map((sec, i) => ({ topic: "/a", sec, value: { v: 10 + i } }))),
        await record([1, 2].map((sec, i) => ({ topic: "/a", sec, value: { v: 20 + i } }))),
      ];
      const files = new LiveRecordingFiles(
        async (file) => await finished(parts[Number(file.name)]!.buffer),
      );
      files.files.push(
        { name: "0", startNs: 0n },
        { name: "1", startNs: SEC },
        { name: "2", startNs: SEC },
      );

      const values: unknown[] = [];
      let next;
      do {
        const page = await files.read(0n, 10n * SEC, ["/a"], pageBytes, next);
        values.push(...page.messages.map((msg) => (msg.message as { v: unknown }).v));
        next = page.next;
      } while (next);

      expect(values).toEqual([0, 1, 2, 10, 11, 12, 20, 21]);
    },
  );

  it("reads on in the next file when the one a page ended in was evicted", async () => {
    const parts = [
      await record([0, 1].map((sec, i) => ({ topic: "/a", sec, value: { v: i } }))),
      await record([1, 1].map((sec, i) => ({ topic: "/a", sec, value: { v: 10 + i } }))),
      await record([1, 2].map((sec, i) => ({ topic: "/a", sec, value: { v: 20 + i } }))),
    ];
    const files = new LiveRecordingFiles(
      async (file) => await finished(parts[Number(file.name)]!.buffer),
    );
    files.files.push(
      { name: "0", startNs: 0n },
      { name: "1", startNs: SEC },
      { name: "2", startNs: SEC },
    );

    // Given a page that ended in the second file, evicted while the older first one stays
    let page = await files.read(0n, 10n * SEC, ["/a"], 1);
    while (page.next?.file !== "1" || page.messages.length === 0) {
      page = await files.read(0n, 10n * SEC, ["/a"], 1, page.next);
    }
    await files.drop(["1"]);
    const rest = await files.read(0n, 10n * SEC, ["/a"], 1e6, page.next);

    // Then only the third file is left to read, from its start
    expect(rest.messages.map((msg) => (msg.message as { v: unknown }).v)).toEqual([20, 21]);
  });

  it.each([
    { where: "one file", split: 3 },
    { where: "two files", split: 2 },
  ])("backfills transform frames received at the same time, from $where", async ({ split }) => {
    // Given three messages at 1 s, the first with an older pose of frame "b"
    const tf = (...frames: [string, number][]) => ({
      topic: "/tf",
      sec: 1,
      value: { transforms: frames.map(([frame, pose]) => ({ child_frame_id: frame, pose })) },
    });
    const messages = [tf(["a", 1], ["b", 1]), tf(["c", 1]), tf(["b", 2])];
    const parts = [await record(messages.slice(0, split)), await record(messages.slice(split))];
    const files = new LiveRecordingFiles(
      async (file) => await finished(parts[Number(file.name)]!.buffer),
    );
    files.files.push(
      { name: "0", startNs: SEC },
      { name: "1", startNs: split < 3 ? SEC : undefined },
    );

    // When seeking to 1 s, knowing all frames
    const state = await files.backfill(SEC, ["/tf"], { "/tf": ["a", "b", "c"] });

    // Then each message comes once, as received, so the newest pose of "b" is applied last
    expect(state.map((msg) => msg.message)).toEqual(messages.map((msg) => msg.value));
  });

  it("reads a file while it is being written, after writing its open chunk", async () => {
    const recording = await record([{ topic: "/a", sec: 1, value: { v: 1 } }], { end: false });
    const ends: bigint[] = [];
    const reader = await openGrowing(
      recording.buffer,
      await loadDecompressHandlers(),
      async (end) => {
        ends.push(end); // the writer flushes only when a read reaches its open chunk
        await recording.writer.flushChunk();
      },
    );
    const files = new LiveRecordingFiles(async () => reader);
    files.files.push({ name: "example.mcap", startNs: SEC });

    expect(summary((await files.read(0n, 10n * SEC, ["/a"], 1e6)).messages)).toEqual(["/a@1"]);
    await recording.add([{ topic: "/a", sec: 2, value: { v: 2 } }]);
    expect(summary((await files.read(0n, 10n * SEC, ["/a"], 1e6)).messages)).toEqual([
      "/a@1",
      "/a@2",
    ]);
    await files.backfill(3n * SEC, ["/a"], {});
    expect(ends).toEqual([10n * SEC, 10n * SEC, 3n * SEC]);
  });

  it("skips a file it can't open now, and drops only what was evicted", async () => {
    const one = await record([{ topic: "/a", sec: 2, value: { v: 1 } }]);
    const two = await record([{ topic: "/a", sec: 6, value: { v: 2 } }]);
    let available = false;
    const files = new LiveRecordingFiles(async (file) =>
      file.name === "two.mcap"
        ? await finished(two.buffer)
        : available
          ? await finished(one.buffer)
          : undefined,
    );
    files.files.push({ name: "one.mcap", startNs: SEC }, { name: "two.mcap", startNs: 5n * SEC });

    // A file not found right now (e.g. while it is moved) stays
    expect((await files.read(0n, 10n * SEC, ["/a"], 1e6)).messages).toHaveLength(1);
    expect(files.oldestNs()).toBe(SEC);
    available = true;
    expect((await files.read(0n, 10n * SEC, ["/a"], 1e6)).messages).toHaveLength(2);

    // Evicted files go
    expect(await files.drop(["one.mcap"])).toBe(5n * SEC);
  });
});
