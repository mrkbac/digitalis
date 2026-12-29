// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  McapIndexedReader,
  McapTypes,
  McapWriter,
  TempBuffer,
  checkChunk,
} from "@digitalis/mcap-core";

import { loadDecompressHandlers } from "./decompressHandlers";
import {
  ChunkJob,
  ExportMcapOptions,
  countCarriedMessages,
  countTimesInRange,
  exportMcap,
  getMessageTimeRange,
  loadRewriteChunkDeps,
  readMessageTimes,
  rewriteChunk,
} from "./exportMcap";

type Input = { reader: McapIndexedReader; buffer: TempBuffer };

/** Three topics, 10 messages each at t=0..9, in chunks of about `chunkSize` bytes. */
async function makeInput({
  chunkSize,
  useMessageIndex = true,
  useStatistics = true,
}: {
  chunkSize?: number;
  useMessageIndex?: boolean;
  useStatistics?: boolean;
} = {}): Promise<Input> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize, useMessageIndex, useStatistics });
  await writer.start({ profile: "ros2", library: "test" });
  const schemaId = await writer.registerSchema({
    name: "std_msgs/String",
    encoding: "ros2msg",
    data: new TextEncoder().encode("string data"),
  });
  const channelIds = [];
  for (const topic of ["/a", "/b", "/c"]) {
    channelIds.push(
      await writer.registerChannel({
        topic,
        schemaId,
        messageEncoding: "cdr",
        metadata: new Map(),
      }),
    );
  }
  for (let t = 0; t < 10; t++) {
    for (const channelId of channelIds) {
      await writer.addMessage({
        channelId,
        sequence: t,
        logTime: BigInt(t),
        publishTime: BigInt(t),
        data: new Uint8Array([channelId, t]),
      });
    }
  }
  await writer.addAttachment({
    name: "calib.yaml",
    mediaType: "text/yaml",
    logTime: 100n, // after the last message
    createTime: 0n,
    data: new Uint8Array([1]),
  });
  await writer.addMetadata({ name: "info", metadata: new Map([["k", "v"]]) });
  await writer.end();
  return { reader: await McapIndexedReader.Initialize({ readable: buffer }), buffer };
}

/**
 * "/tf_static" messages at t=0 and t=1, and "/a" messages at t=0..9, one per small chunk.
 * `staticPayloads` are the static messages' payloads at t=1, after the one at t=0.
 */
async function makeStaticTransformInput({
  staticPayloads = [new Uint8Array([11])],
  useMessageIndex = true,
}: {
  staticPayloads?: Uint8Array[];
  useMessageIndex?: boolean;
} = {}): Promise<Input> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 50, useMessageIndex });
  await writer.start({ profile: "ros2", library: "test" });
  const schemaId = await writer.registerSchema({
    name: "tf2_msgs/TFMessage",
    encoding: "ros2msg",
    data: new Uint8Array(),
  });
  const register = async (topic: string) =>
    await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "cdr",
      metadata: new Map(),
    });
  const tfStatic = await register("/tf_static");
  const data = await register("/a");
  const add = async (channelId: number, t: number, payload: Uint8Array) => {
    await writer.addMessage({
      channelId,
      sequence: t,
      logTime: BigInt(t),
      publishTime: BigInt(t),
      data: payload,
    });
  };
  await add(tfStatic, 0, new Uint8Array([10]));
  for (let t = 0; t < 10; t++) {
    if (t === 1) {
      for (const payload of staticPayloads) {
        await add(tfStatic, 1, payload);
      }
    }
    await add(data, t, new Uint8Array([t]));
  }
  await writer.end();
  return {
    reader: await McapIndexedReader.Initialize({ readable: buffer }),
    buffer,
  };
}

// MessageIndex record: opcode, u64 record length, u16 channel id, u32 entries length
const damagedIndexFields: [field: string, offsetInRecord: number, value: number][] = [
  ["opcode", 0, 0xff],
  ["record length", 1, 0xff],
  ["entries length", 14, 0xff],
  ["entries length (to 0)", 11, 0],
];

/** Overwrites a byte of the 2nd chunk's first message index record */
function damageMessageIndex({ reader, buffer }: Input, offsetInRecord: number, value: number) {
  const { chunkStartOffset, chunkLength } = reader.chunkIndexes[1]!;
  buffer.get()[Number(chunkStartOffset + chunkLength) + offsetInRecord] = value;
}

async function runExport(input: Input, options: ExportMcapOptions) {
  const output = new TempBuffer();
  const result = await exportMcap(input.reader, input.buffer, output, options);
  const reader = await McapIndexedReader.Initialize({
    readable: output,
    decompressHandlers: await loadDecompressHandlers(),
  });
  const messages: { topic: string; logTime: number; data: number[] }[] = [];
  for await (const message of reader.readMessages()) {
    messages.push({
      topic: reader.channelsById.get(message.channelId)!.topic,
      logTime: Number(message.logTime),
      data: [...message.data],
    });
  }
  const times = (topic: string) => messages.filter((m) => m.topic === topic).map((m) => m.logTime);
  return { result, reader, messages, times };
}

describe("exportMcap", () => {
  it.each([
    ["one chunk", {}],
    ["many chunks", { chunkSize: 100 }],
    ["many chunks without message indexes", { chunkSize: 100, useMessageIndex: false }],
  ])("keeps, drops, renames, decimates and trims (%s)", async (_name, inputOptions) => {
    const input = await makeInput(inputOptions);
    const progress: number[] = [];

    const { result, reader, messages, times } = await runExport(input, {
      topics: new Map([
        ["/a", { outputTopic: "/renamed" }],
        ["/b", { everyNth: 2 }],
      ]),
      startTime: 2n,
      endTime: 6n,
      onProgress: (p) => progress.push(p),
    });

    expect([...reader.channelsById.values()].map((c) => c.topic).sort()).toEqual([
      "/b",
      "/renamed",
    ]);
    expect(times("/renamed")).toEqual([2, 3, 4, 5, 6]);
    // Decimation counts across chunk boundaries.
    expect(times("/b")).toEqual([2, 4, 6]);
    // Payloads are untouched.
    expect(messages.find((m) => m.topic === "/renamed")!.data).toEqual([0, 2]);
    expect(result.messageCount).toBe(8);
    expect(reader.schemasById.size).toBe(1);
    expect(reader.statistics?.messageCount).toBe(8n);
    expect(reader.statistics?.messageStartTime).toBe(2n);
    expect(reader.statistics?.messageEndTime).toBe(6n);
    expect(reader.attachmentIndexes).toHaveLength(0);
    expect(reader.metadataIndexes).toHaveLength(0);
    expect(progress.at(-1)).toBe(1);
  });

  it("keeps counting a decimated topic through chunks that end up empty", async () => {
    // Each small chunk holds one /b message, so every other rewritten chunk keeps nothing.
    const input = await makeInput({ chunkSize: 100, useMessageIndex: false });
    const { times } = await runExport(input, { topics: new Map([["/b", { everyNth: 2 }]]) });
    expect(times("/b")).toEqual([0, 2, 4, 6, 8]);
  });

  it("copies chunks as-is when nothing in them changes", async () => {
    const input = await makeInput({ chunkSize: 100 });
    const { reader, times } = await runExport(input, {
      topics: new Map([
        ["/a", {}],
        ["/b", {}],
        ["/c", {}],
      ]),
      compression: "none",
    });

    expect(times("/a")).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(reader.statistics?.messageCount).toBe(30n);
    expect(reader.chunkIndexes.map((c) => c.uncompressedSize)).toEqual(
      input.reader.chunkIndexes.map((c) => c.uncompressedSize),
    );
  });

  it.each(damagedIndexFields)(
    "rebuilds a message index whose %s is damaged",
    async (_field, offsetInRecord, value) => {
      const input = await makeInput({ chunkSize: 100 });
      damageMessageIndex(input, offsetInRecord, value);

      const { reader, times } = await runExport(input, {
        topics: new Map([
          ["/a", {}],
          ["/b", {}],
          ["/c", {}],
        ]),
        compression: "none",
      });

      for (const topic of ["/a", "/b", "/c"]) {
        expect(times(topic)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      }
      expect([...reader.statistics!.channelMessageCounts.values()]).toEqual([10n, 10n, 10n]);
    },
  );

  it("copies a chunk whose data and message index are damaged, so readers still notice", async () => {
    const input = await makeInput({ chunkSize: 100 });
    damageMessageIndex(input, 0, 0xff);
    const { chunkStartOffset, chunkLength } = input.reader.chunkIndexes[1]!;
    // The chunk's last byte
    input.buffer.get()[Number(chunkStartOffset + chunkLength) - 1]! ^= 0xff;
    const output = new TempBuffer();
    await exportMcap(input.reader, input.buffer, output, {
      topics: new Map([
        ["/a", {}],
        ["/b", {}],
        ["/c", {}],
      ]),
      compression: "none",
    });
    const reader = await McapIndexedReader.Initialize({ readable: output });
    const errors = await Promise.all(
      reader.chunkIndexes.map(async (chunk) => await checkChunk(output, {}, chunk)),
    );
    expect(errors.map((error) => error != undefined)).toEqual(
      reader.chunkIndexes.map((_chunk, i) => i === 1),
    );
  });

  it.each([true, false])(
    "refuses to rewrite damaged data (damaged index: %s)",
    async (isIndexDamaged) => {
      const input = await makeInput({ chunkSize: 100 });
      if (isIndexDamaged) {
        damageMessageIndex(input, 0, 0xff);
      }
      const { chunkStartOffset, chunkLength } = input.reader.chunkIndexes[1]!;
      input.buffer.get()[Number(chunkStartOffset + chunkLength) - 1]! ^= 0xff;

      await expect(
        runExport(input, {
          topics: new Map(["/a", "/b", "/c"].map((topic) => [topic, { outputTopic: `${topic}2` }])),
        }),
      ).rejects.toThrow("Chunk CRC mismatch");
    },
  );

  it("rewrites every message of a chunk that has bytes after its records", async () => {
    // Given the only chunk, made 3 bytes longer
    const input = await makeInput();
    const chunk = input.reader.chunkIndexes[0]!;
    const bytes = input.buffer.get();
    const end = Number(chunk.chunkStartOffset + chunk.chunkLength);
    const padded = new Uint8Array([...bytes.slice(0, end), 0, 0, 0, ...bytes.slice(end)]);
    chunk.chunkLength += 3n;
    new DataView(padded.buffer).setBigUint64(
      Number(chunk.chunkStartOffset) + 1,
      chunk.chunkLength - 9n,
      true,
    );
    for (const [id, offset] of chunk.messageIndexOffsets) {
      chunk.messageIndexOffsets.set(id, offset + 3n);
    }

    // When a renamed topic makes the export rewrite it
    const { times } = await runExport(
      { reader: input.reader, buffer: new TempBuffer(padded) },
      { topics: new Map([["/a", { outputTopic: "/renamed" }]]) },
    );

    // Then
    expect(times("/renamed")).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("decimates across a chunk whose message index is damaged", async () => {
    const input = await makeInput({ chunkSize: 100 });
    damageMessageIndex(input, 11, 0);
    const { times } = await runExport(input, { topics: new Map([["/b", { everyNth: 2 }]]) });
    expect(times("/b")).toEqual([0, 2, 4, 6, 8]);
  });

  it.each([true, false])(
    "finds the message time range and keeps attachments outside it (statistics: %s)",
    async (useStatistics) => {
      const input = await makeInput({ chunkSize: 100, useStatistics });
      expect(input.reader.statistics != undefined).toBe(useStatistics);

      const range = getMessageTimeRange(input.reader);
      const { reader, result } = await runExport(input, {
        topics: new Map([["/a", {}]]),
        startTime: range?.start,
        endTime: range?.end,
        includeAttachments: true,
      });

      expect(range).toEqual({ start: 0n, end: 9n });
      expect(result.messageCount).toBe(10);
      expect(reader.attachmentIndexes.map((a) => a.name)).toEqual(["calib.yaml"]);
    },
  );

  it("keeps attachments outside the message range on a full-range export", async () => {
    const input = await makeInput();
    const { reader, times } = await runExport(input, {
      topics: new Map([["/c", {}]]),
      includeAttachments: true,
      includeMetadata: true,
    });

    expect(times("/c")).toHaveLength(10);
    expect(reader.chunkIndexes[0]!.compression).toBe("zstd");
    expect(reader.attachmentIndexes.map((a) => a.name)).toEqual(["calib.yaml"]);
    expect(reader.metadataIndexes.map((m) => m.name)).toEqual(["info"]);
  });

  it("leaves out a damaged metadata record", async () => {
    const input = await makeInput();
    const { offset } = input.reader.metadataIndexes[0]!;
    // The high byte of the record's length
    input.buffer.get()[Number(offset) + 7]! ^= 0xff;

    const { reader, times } = await runExport(input, {
      topics: new Map([["/c", {}]]),
      includeMetadata: true,
    });

    expect(times("/c")).toHaveLength(10);
    expect(reader.metadataIndexes).toEqual([]);
  });

  it("carries static transforms from before a trimmed start to the clip start", async () => {
    const input = await makeStaticTransformInput();
    const { messages, reader } = await runExport(input, {
      topics: new Map([
        ["/tf_static", {}],
        ["/a", {}],
      ]),
      startTime: 5n,
      endTime: 7n,
    });

    // Both earlier static messages, in order, moved to the clip start so the range stays 5..7.
    expect(messages.filter((m) => m.topic === "/tf_static")).toEqual([
      { topic: "/tf_static", logTime: 5, data: [10] },
      { topic: "/tf_static", logTime: 5, data: [11] },
    ]);
    expect(messages.filter((m) => m.topic === "/a").map((m) => m.logTime)).toEqual([5, 6, 7]);
    expect(reader.statistics?.messageStartTime).toBe(5n);
    expect(reader.statistics?.messageCount).toBe(5n);
  });

  it("carries nothing for dropped static topics or other topics", async () => {
    const input = await makeStaticTransformInput();
    const { messages } = await runExport(input, {
      topics: new Map([["/a", {}]]),
      startTime: 5n,
    });
    expect(messages.map((m) => m.logTime)).toEqual([5, 6, 7, 8, 9]);
  });

  it("writes carried static transforms in bounded chunks, in order", async () => {
    const big = (n: number) => new Uint8Array(600 * 1024).fill(n);
    const input = await makeStaticTransformInput({ staticPayloads: [big(1), big(2), big(3)] });
    const deps = await loadRewriteChunkDeps();
    const jobs: ChunkJob[] = [];
    const { messages } = await runExport(input, {
      topics: new Map([["/tf_static", {}]]),
      startTime: 5n,
      compression: "none",
      processChunk: async (job) => {
        jobs.push(job);
        return rewriteChunk(job, deps);
      },
    });
    // 1.8 MiB of history in two chunks of at most about 1 MiB plus one message
    expect(jobs.map((job) => job.records.byteLength < 1.7 * 1024 * 1024)).toEqual([true, true]);
    expect(messages.map((m) => [m.logTime, m.data[0]])).toEqual([
      [5, 10],
      [5, 1],
      [5, 2],
      [5, 3],
    ]);
  });

  it("stops reading earlier chunks without message indexes once aborted", async () => {
    const input = await makeStaticTransformInput({ useMessageIndex: false });
    const controller = new AbortController();
    let readsAfterAbort = 0;
    // Abort while scanning a history chunk after the last static message, so none is yielded
    const abortAt = input.reader.chunkIndexes.find(
      (chunk) => chunk.messageStartTime === 2n,
    )!.chunkStartOffset;
    const readable: McapTypes.IReadable = {
      size: async () => await input.buffer.size(),
      read: async (offset, size) => {
        if (controller.signal.aborted) {
          readsAfterAbort++;
        } else if (offset === abortAt) {
          controller.abort();
        }
        return await input.buffer.read(offset, size);
      },
    };
    const reader = await McapIndexedReader.Initialize({ readable });
    await expect(
      exportMcap(reader, readable, new TempBuffer(), {
        topics: new Map([["/tf_static", {}]]),
        startTime: 8n,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(readsAfterAbort).toBe(0);
  });

  it("stops when aborted", async () => {
    const input = await makeInput();
    const controller = new AbortController();
    controller.abort();
    await expect(
      exportMcap(input.reader, input.buffer, new TempBuffer(), {
        topics: new Map([["/a", {}]]),
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });
});

describe("rewriteChunk", () => {
  it("skips decompression for an empty compressed chunk", () => {
    const decompress = vi.fn(() => {
      throw new Error("empty input");
    });
    const result = rewriteChunk(
      {
        records: new Uint8Array(0),
        compression: "zstd",
        uncompressedSize: 0n,
        uncompressedCrc: 0,
        startTime: 0n,
        endTime: 0n,
        channels: new Map(),
        topicCounters: new Map(),
        outputCompression: "none",
      },
      { decompressHandlers: { zstd: decompress }, compressZstd: (data) => data },
    );
    expect(decompress).not.toHaveBeenCalled();
    expect(result.bytes.byteLength).toBe(0);
  });

  it("rejects a record that reaches past the end of the chunk", () => {
    // A Message record of 100 bytes that has only 10
    const records = new Uint8Array(1 + 8 + 10);
    records[0] = 5;
    records[1] = 100;
    const job: ChunkJob = {
      records,
      compression: "",
      uncompressedSize: BigInt(records.byteLength),
      uncompressedCrc: 0,
      startTime: 0n,
      endTime: 0n,
      channels: new Map([[0, { topic: "/a", everyNth: 1 }]]),
      topicCounters: new Map(),
      outputCompression: "none",
    };
    expect(() =>
      rewriteChunk(job, { decompressHandlers: {}, compressZstd: (data) => data }),
    ).toThrow("past the end of its chunk");
  });
});

describe("readMessageTimes", () => {
  it("counts messages per channel in a range from the message indexes", async () => {
    const { reader, buffer } = await makeInput({ chunkSize: 100 });
    const times = (await readMessageTimes(reader, buffer))!;
    expect(times.size).toBe(3);
    expect(countTimesInRange(times.get(0)!, 2n, 6n)).toBe(5);
    expect(countTimesInRange(times.get(0)!, 10n, 20n)).toBe(0);
    expect(countTimesInRange(times.get(0)!, 0n, 9n)).toBe(10);
  });

  it("counts the static transforms an export carries to a trimmed start", async () => {
    const input = await makeStaticTransformInput();
    const times = (await readMessageTimes(input.reader, input.buffer))!;
    const channelTimes = (topic: string) =>
      [...input.reader.channelsById.values()]
        .filter((channel) => channel.topic === topic)
        .map((channel) => times.get(channel.id)!);
    expect(countCarriedMessages("/tf_static", channelTimes("/tf_static"), 5n, 7n)).toBe(2);
    expect(countCarriedMessages("/tf_static", channelTimes("/tf_static"), 0n, 7n)).toBe(0);
    expect(countCarriedMessages("/a", channelTimes("/a"), 5n, 7n)).toBe(0);
    // Matches the export: no static message lies in 5..7, yet two are written
    const { result } = await runExport(input, {
      topics: new Map([["/tf_static", {}]]),
      startTime: 5n,
      endTime: 7n,
    });
    expect(result.messageCount).toBe(2);
  });

  it.each(damagedIndexFields)(
    "returns undefined when the %s of a message index is damaged",
    async (_field, offsetInRecord, value) => {
      const input = await makeInput({ chunkSize: 100 });
      damageMessageIndex(input, offsetInRecord, value);
      expect(await readMessageTimes(input.reader, input.buffer)).toBeUndefined();
    },
  );

  it("returns undefined without message indexes", async () => {
    const { reader, buffer } = await makeInput({ chunkSize: 100, useMessageIndex: false });
    expect(await readMessageTimes(reader, buffer)).toBeUndefined();
  });
});
