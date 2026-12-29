// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";
import { loadDecompressHandlers } from "@digitalis/mcap-support";

import { summarizeMcap } from "./summarizeMcap";
import { renderThumbnail } from "./thumbnail";

// jsdom cannot decode images; keep the frame selection real and fake only the rendering.
vi.mock("./thumbnail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./thumbnail")>()),
  renderThumbnail: vi.fn(async ({ format }: { format: string }) => `thumb:${format}`),
}));

// Real by default; one test makes the handler load fail.
vi.mock("@digitalis/mcap-support", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@digitalis/mcap-support")>();
  return { ...actual, loadDecompressHandlers: vi.fn(actual.loadDecompressHandlers) };
});

const SEC = 1_000_000_000n;
const NOW_MS = Date.UTC(2026, 10, 1);

async function writeMcap(
  logTimes: bigint[],
  opts: { chunkSize?: number; summary?: boolean } = {},
): Promise<Blob> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({
    writable: buffer,
    chunkSize: opts.chunkSize,
    repeatSchemas: opts.summary ?? true,
    repeatChannels: opts.summary ?? true,
    useStatistics: opts.summary ?? true,
    useChunkIndex: opts.summary ?? true,
    useSummaryOffsets: opts.summary ?? true,
    useMessageIndex: opts.summary ?? true,
  });
  await writer.start({ library: "", profile: "" });
  const schemaId = await writer.registerSchema({
    name: "pkg/Msg",
    encoding: "jsonschema",
    data: new Uint8Array(),
  });
  const a = await writer.registerChannel({
    topic: "/a",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  const b = await writer.registerChannel({
    topic: "/b",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (const [i, logTime] of logTimes.entries()) {
    await writer.addMessage({
      channelId: i % 2 === 0 ? a : b,
      sequence: i,
      logTime,
      publishTime: logTime,
      data: new Uint8Array([1]),
    });
  }
  await writer.end();
  return new Blob([new Uint8Array(buffer.get())]);
}

describe("summarizeMcap", () => {
  const t0 = 1_780_000_000n * SEC; // 2026-05-28

  it("reads topics, counts and time bounds from the summary", async () => {
    const summary = await summarizeMcap(await writeMcap([t0, t0 + SEC, t0 + 2n * SEC]), NOW_MS);
    expect(summary).toEqual({
      start: { sec: 1_780_000_000, nsec: 0 },
      end: { sec: 1_780_000_002, nsec: 0 },
      messages: 3,
      topics: [
        { name: "/a", schema: "pkg/Msg", messages: 2 },
        { name: "/b", schema: "pkg/Msg", messages: 1 },
      ],
    });
  });

  it("indexes event messages by schema with their recording timestamp", async () => {
    const buffer = new TempBuffer();
    const writer = new McapWriter({ writable: buffer });
    await writer.start({ library: "", profile: "" });
    const encoder = new TextEncoder();
    const schemaId = await writer.registerSchema({
      name: "foxglove.Event",
      encoding: "jsonschema",
      data: encoder.encode('{"type":"object"}'),
    });
    const channelId = await writer.registerChannel({
      topic: "/annotations",
      schemaId,
      messageEncoding: "json",
      metadata: new Map(),
    });
    const start = { sec: 1_780_000_000, nsec: 50 };
    const end = { sec: 1_780_000_001, nsec: 50 };
    await writer.addMessage({
      channelId,
      sequence: 1,
      logTime: t0,
      publishTime: t0,
      data: encoder.encode(
        JSON.stringify({
          start_time: start,
          end_time: end,
          metadata: [{ key: "name", value: "Reached waypoint" }],
        }),
      ),
    });
    await writer.end();
    const summary = await summarizeMcap(new Blob([new Uint8Array(buffer.get())]), NOW_MS);
    expect(summary.events).toEqual([{ name: "Reached waypoint", start, end }]);
  });

  it("ignores chunks with outlier stamps", async () => {
    // One message per chunk, so the 1970 stamp lands in its own chunk.
    const file = await writeMcap([5n * SEC, t0, t0 + 10n * SEC], {
      chunkSize: 1,
    });
    const summary = await summarizeMcap(file, NOW_MS);
    expect(summary.start).toEqual({ sec: 1_780_000_000, nsec: 0 });
    expect(summary.end).toEqual({ sec: 1_780_000_010, nsec: 0 });
  });

  it("keeps simulation time when no stamp looks like wall-clock time", async () => {
    const summary = await summarizeMcap(await writeMcap([5n * SEC, 7n * SEC]), NOW_MS);
    expect(summary.start).toEqual({ sec: 5, nsec: 0 });
    expect(summary.end).toEqual({ sec: 7, nsec: 0 });
  });

  it("rebuilds the summary of a file that was written without one", async () => {
    const file = await writeMcap([t0, t0 + SEC], { summary: false });
    await expect(summarizeMcap(file, NOW_MS)).resolves.toMatchObject({
      start: { sec: 1_780_000_000, nsec: 0 },
      end: { sec: 1_780_000_001, nsec: 0 },
      messages: 2,
      topics: [
        { name: "/a", schema: "pkg/Msg", messages: 1 },
        { name: "/b", schema: "pkg/Msg", messages: 1 },
      ],
    });
  });

  it("reports a file without a summary that is too large to scan here", async () => {
    const file = await writeMcap([t0], { summary: false });
    Object.defineProperty(file, "size", { value: 65 * 1024 * 1024 });
    await expect(summarizeMcap(file, NOW_MS)).resolves.toEqual({ noSummary: true });
  });

  it("fails, instead of reporting no summary, when the decompressors can't load", async () => {
    // A failed load must not pass for a file without a summary, which is cached.
    const file = await writeMcap([t0], { summary: false });
    vi.mocked(loadDecompressHandlers).mockRejectedValueOnce(new Error("chunk load failed"));
    await expect(summarizeMcap(file, NOW_MS)).rejects.toThrow("chunk load failed");
  });

  it("lists a cut-off file by the messages it has, not as an error", async () => {
    const file = await writeMcap([1n * SEC]);
    const cutOff = new Blob([
      (await file.arrayBuffer()).slice(0, file.size - 40),
      new Uint8Array(8),
    ]);
    await expect(summarizeMcap(cutOff, NOW_MS)).resolves.toMatchObject({ messages: 1 });
    const onlyMagic = file.slice(0, 12);
    await expect(summarizeMcap(onlyMagic, NOW_MS)).resolves.toEqual({ noSummary: true });
    await expect(summarizeMcap(new Blob([new Uint8Array(200)]), NOW_MS)).rejects.toThrow();
  });

  it("fails, instead of reporting no summary, when the header can't be read right now", async () => {
    const file = await writeMcap([t0], { summary: false });
    const slice = file.slice.bind(file);
    // Everything behind the magic and the header's length
    file.slice = (start = 0, end = file.size) => {
      if (end <= 17) {
        return slice(start, end);
      }
      throw new DOMException("unreadable", "NotReadableError");
    };
    await expect(summarizeMcap(file, NOW_MS)).rejects.toThrow("unreadable");
  });

  it("makes a thumbnail from the middle frame of the first image topic", async () => {
    const buffer = new TempBuffer();
    const writer = new McapWriter({ writable: buffer, chunkSize: 1 });
    await writer.start({ library: "", profile: "" });
    const schemaId = await writer.registerSchema({
      name: "foxglove.CompressedImage",
      encoding: "jsonschema",
      data: new TextEncoder().encode(
        JSON.stringify({
          type: "object",
          properties: {
            format: { type: "string" },
            data: { type: "string", contentEncoding: "base64" },
          },
        }),
      ),
    });
    for (const topic of ["/z_cam", "/a_cam"]) {
      const channelId = await writer.registerChannel({
        topic,
        schemaId,
        messageEncoding: "json",
        metadata: new Map(),
      });
      for (const i of [0, 1, 2]) {
        const logTime = t0 + BigInt(i) * SEC;
        const message = { format: `${topic}-${i}`, data: "AQI=" };
        await writer.addMessage({
          channelId,
          sequence: i,
          logTime,
          publishTime: logTime,
          data: new TextEncoder().encode(JSON.stringify(message)),
        });
      }
    }
    await writer.end();

    const summary = await summarizeMcap(new Blob([new Uint8Array(buffer.get())]), NOW_MS);
    expect(summary.thumbnail).toBe("thumb:/a_cam-1");
    expect(vi.mocked(renderThumbnail).mock.calls[0]![0].data).toEqual(new Uint8Array([1, 2]));
  });
});
