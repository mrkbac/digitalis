// SPDX-License-Identifier: MPL-2.0

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

import { LiveRecordingIndex } from "./liveRecordingIndex";

/** One file with a chunk per second, as the recorder writes it: /a every second, /b at 2 s. */
async function recordedFile() {
  const index = new LiveRecordingIndex();
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 0 });
  await writer.start({ profile: "", library: "" });
  const file = index.addFile("live-test.mcap");
  const ids = new Map<string, number>();
  for (const topic of ["/a", "/b"]) {
    const id = await writer.registerChannel({
      topic,
      schemaId: 0,
      messageEncoding: "json",
      metadata: new Map(),
    });
    ids.set(topic, id);
    index.addChannel(file, id, topic);
  }
  const messages: [string, number][] = [
    ["/a", 1],
    ["/a", 2],
    ["/b", 2],
    ["/a", 3],
  ];
  for (const [topic, sec] of messages) {
    const channelId = ids.get(topic)!;
    await writer.addMessage({
      channelId,
      sequence: 0,
      logTime: BigInt(sec) * 1_000_000_000n,
      publishTime: 7n,
      data: new TextEncoder().encode(`${topic}@${sec}`),
    });
    // chunkSize 0: every message is a chunk of its own
    index.addChunk(file, writer.chunkIndexes.at(-1)!, new Set([channelId]));
  }
  await writer.end();
  const bytes = buffer.get();
  const read = (startSec: number, endSec: number, topics?: string[]) =>
    index
      .chunksInRange(
        BigInt(startSec) * 1_000_000_000n,
        BigInt(endSec) * 1_000_000_000n,
        topics && new Set(topics),
      )
      .flatMap((chunk) =>
        index.messages(
          chunk,
          bytes.subarray(
            Number(chunk.index.chunkStartOffset),
            Number(chunk.index.chunkStartOffset + chunk.index.chunkLength),
          ),
          {},
          {
            startNs: BigInt(startSec) * 1_000_000_000n,
            endNs: BigInt(endSec) * 1_000_000_000n,
            topics: topics && new Set(topics),
          },
        ),
      )
      .map((msg) => new TextDecoder().decode(msg.data));
  return { index, file, read };
}

describe("LiveRecordingIndex", () => {
  it("reads back a time range and topics from the recorded chunks", async () => {
    const { index, read } = await recordedFile();
    expect(index.startNs()).toBe(1_000_000_000n);
    expect(read(0, 10)).toEqual(["/a@1", "/a@2", "/b@2", "/a@3"]);
    expect(read(2, 2)).toEqual(["/a@2", "/b@2"]);
    expect(read(0, 10, ["/b"])).toEqual(["/b@2"]);
    // Only chunks with a wanted topic are read
    expect(index.chunksInRange(0n, 10_000_000_000n, new Set(["/b"]))).toHaveLength(1);
  });

  it("finds the last chunk per topic for a seek", async () => {
    const { index } = await recordedFile();
    const at = (sec: number) =>
      index
        .backfillChunks(BigInt(sec) * 1_000_000_000n, new Set(["/a", "/b"]))
        .map((chunk) => chunk.index.messageStartTime / 1_000_000_000n);
    expect(at(3)).toEqual([2n, 3n]); // /b's chunk at 2 s, /a's at 3 s
    expect(at(1)).toEqual([1n]); // /b had nothing yet
  });

  it("starts later once a file is dropped, and pages stay valid", async () => {
    const { index, file } = await recordedFile();
    const second = index.addFile("live-later.mcap");
    index.addChunk(
      second,
      {
        messageStartTime: 4_000_000_000n,
        messageEndTime: 4_000_000_000n,
        chunkStartOffset: 0n,
        chunkLength: 0n,
        messageIndexOffsets: new Map(),
        messageIndexLength: 0n,
        compression: "",
        compressedSize: 0n,
        uncompressedSize: 0n,
      },
      new Set(),
    );
    const all = () => index.chunksInRange(0n, 10_000_000_000n, undefined);
    const seq = all().at(-1)!.seq;
    index.dropFile(file);
    expect(index.files()).toEqual([second]);
    expect(index.startNs()).toBe(4_000_000_000n);
    // A page that was to continue at the later file's chunk still finds it
    expect(
      index.chunksInRange(0n, 10_000_000_000n, undefined, seq).map((chunk) => chunk.file),
    ).toEqual([second]);
  });
});
