// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  IWritable,
  McapByteReader,
  type McapIndexedReader,
  McapRecordBuilder,
  McapTypes,
  Opcode,
  messageIndexLists,
  checkChunk,
  decompressChunk,
  parseRecord,
} from "@digitalis/mcap-core";

import { loadDecompressHandlers } from "./decompressHandlers";
import { defaultIsStaticTransformTopic } from "./staticTransformTopic";

export type ExportTopicOptions = {
  /** Topic name in the output file. Defaults to the input topic name. */
  outputTopic?: string;
  /** Keep only every Nth message of this topic (1 = keep all). */
  everyNth?: number;
};

export type ExportCompression = "zstd" | "none";

export type ExportMcapOptions = {
  /** Input topics to keep. Topics not in this map are dropped. */
  topics: ReadonlyMap<string, ExportTopicOptions>;
  /** Inclusive log time range in nanoseconds. Defaults to the whole file. */
  startTime?: bigint;
  endTime?: bigint;
  includeAttachments?: boolean;
  includeMetadata?: boolean;
  /** Compression of chunks that have to be rewritten. Default zstd. */
  compression?: ExportCompression;
  /**
   * Rewrites one chunk. Pass a function that runs {@link rewriteChunk} in a worker pool to
   * spread the work over several cores. Defaults to running it on the calling thread.
   */
  processChunk?: (job: ChunkJob) => Promise<ChunkResult | undefined>;
  /** How many chunks may be in flight at once. Use the worker pool size. Default 1. */
  concurrency?: number;
  /** Called with a value between 0 and 1 as chunks are written. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
};

export type ExportMcapResult = {
  messageCount: number;
};

/** A chunk whose messages need filtering. Sent to {@link rewriteChunk}, possibly in a worker. */
export type ChunkJob = {
  /** The chunk's (compressed) records. */
  records: Uint8Array;
  compression: string;
  uncompressedSize: bigint;
  /** 0 if not computed */
  uncompressedCrc: number;
  startTime: bigint;
  endTime: bigint;
  /** Kept channel id -> decimation. Messages of other channels are dropped. */
  channels: ReadonlyMap<number, { topic: string; everyNth: number }>;
  /** Number of in-range messages per topic before this chunk, for decimation. */
  topicCounters: ReadonlyMap<string, number>;
  outputCompression: ExportCompression;
};

/** A rewritten chunk: a Chunk record followed by its MessageIndex records. */
export type ChunkResult = {
  bytes: Uint8Array;
  chunkLength: bigint;
  /** Offsets of the MessageIndex records relative to the start of `bytes`. */
  messageIndexOffsets: Map<number, bigint>;
  messageIndexLength: bigint;
  messageStartTime: bigint;
  messageEndTime: bigint;
  compression: string;
  compressedSize: bigint;
  uncompressedSize: bigint;
  channelMessageCounts: Map<number, number>;
  /** In-range messages per topic seen in this chunk, including decimated ones. */
  topicSeen: Map<string, number>;
};

export type RewriteChunkDeps = {
  decompressHandlers: McapTypes.DecompressHandlers;
  compressZstd: (data: Uint8Array) => Uint8Array;
};

const MAX_TIME = 0xffff_ffff_ffff_ffffn;
const RECORD_PREFIX = 1 + 8; // opcode + record length
const MESSAGE_LOG_TIME = 2 + 4; // channel id + sequence
const MESSAGE_INDEX_ENTRY = 8 + 8; // log time + offset
/** Size of the chunks static transforms carried to a trimmed start are written in. */
const HISTORY_BATCH_BYTES = 1024 * 1024;

/**
 * Filters one chunk's messages by channel, time and decimation, working on raw record bytes.
 * When no message is kept, `bytes` is empty but `topicSeen` still counts what was seen.
 */
export function rewriteChunk(job: ChunkJob, deps: RewriteChunkDeps): ChunkResult {
  // Throws on a wrong CRC: the rewritten chunk would look intact
  const records = decompressChunk(deps.decompressHandlers, job);
  const view = new DataView(records.buffer, records.byteOffset, records.byteLength);
  const out = new Uint8Array(records.byteLength);
  let outLength = 0;
  const indexes = new Map<number, [bigint, bigint][]>();
  const counters = new Map(job.topicCounters);
  const topicSeen = new Map<string, number>();
  let messageStartTime: bigint | undefined;
  let messageEndTime = 0n;

  for (let offset = 0; offset + RECORD_PREFIX <= records.byteLength;) {
    const opcode = view.getUint8(offset);
    const recordLength = RECORD_PREFIX + Number(view.getBigUint64(offset + 1, true));
    const start = offset;
    offset += recordLength;
    if (offset > records.byteLength) {
      throw new Error("A record reaches past the end of its chunk");
    }
    if (opcode !== Opcode.MESSAGE) {
      continue;
    }
    const channelId = view.getUint16(start + RECORD_PREFIX, true);
    const channel = job.channels.get(channelId);
    if (!channel) {
      continue;
    }
    const logTime = view.getBigUint64(start + RECORD_PREFIX + MESSAGE_LOG_TIME, true);
    if (logTime < job.startTime || logTime > job.endTime) {
      continue;
    }
    const seen = counters.get(channel.topic) ?? 0;
    counters.set(channel.topic, seen + 1);
    topicSeen.set(channel.topic, (topicSeen.get(channel.topic) ?? 0) + 1);
    if (seen % channel.everyNth !== 0) {
      continue;
    }
    let index = indexes.get(channelId);
    if (!index) {
      index = [];
      indexes.set(channelId, index);
    }
    index.push([logTime, BigInt(outLength)]);
    out.set(records.subarray(start, start + recordLength), outLength);
    outLength += recordLength;
    if (messageStartTime == undefined || logTime < messageStartTime) {
      messageStartTime = logTime;
    }
    if (logTime > messageEndTime) {
      messageEndTime = logTime;
    }
  }

  if (messageStartTime == undefined) {
    return {
      bytes: new Uint8Array(0),
      chunkLength: 0n,
      messageIndexOffsets: new Map(),
      messageIndexLength: 0n,
      messageStartTime: 0n,
      messageEndTime: 0n,
      compression: "",
      compressedSize: 0n,
      uncompressedSize: 0n,
      channelMessageCounts: new Map(),
      topicSeen,
    };
  }

  const uncompressed = out.subarray(0, outLength);
  let compression = "";
  let compressed: Uint8Array = uncompressed;
  if (job.outputCompression === "zstd") {
    const zstd = deps.compressZstd(uncompressed);
    if (zstd.byteLength < uncompressed.byteLength) {
      compression = "zstd";
      compressed = zstd;
    }
  }

  const builder = new McapRecordBuilder();
  // uncompressedCrc 0 means "not computed", which the spec allows.
  builder.writeChunk({
    messageStartTime,
    messageEndTime,
    uncompressedSize: BigInt(outLength),
    uncompressedCrc: 0,
    compression,
    records: compressed,
  });
  const chunkLength = BigInt(builder.length);
  const messageIndexOffsets = new Map<number, bigint>();
  const channelMessageCounts = new Map<number, number>();
  for (const [channelId, index] of indexes) {
    messageIndexOffsets.set(channelId, BigInt(builder.length));
    channelMessageCounts.set(channelId, index.length);
    builder.writeMessageIndex({ channelId, records: index });
  }

  return {
    bytes: builder.buffer.slice(),
    chunkLength,
    messageIndexOffsets,
    messageIndexLength: BigInt(builder.length) - chunkLength,
    messageStartTime,
    messageEndTime,
    compression,
    compressedSize: BigInt(compressed.byteLength),
    uncompressedSize: BigInt(outLength),
    channelMessageCounts,
    topicSeen,
  };
}

/** Loads the decompressors and the zstd compressor needed by {@link rewriteChunk}. */
export async function loadRewriteChunkDeps(): Promise<RewriteChunkDeps> {
  const [decompressHandlers, zstd] = await Promise.all([
    loadDecompressHandlers(),
    import("@foxglove/wasm-zstd"),
  ]);
  await zstd.isLoaded;
  return { decompressHandlers, compressZstd: (data) => new Uint8Array(zstd.compress(data)) };
}

/**
 * Counts MessageIndex entries per channel: all of them, and those in [startTime, endTime].
 * Undefined if the chunk has no message index or a damaged one.
 */
function countIndexedMessages(
  bytes: Uint8Array,
  chunk: McapTypes.ChunkIndex,
  startTime: bigint,
  endTime: bigint,
): Map<number, { total: number; inRange: number }> | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lists = chunk.messageIndexOffsets.size > 0 ? messageIndexLists(view, chunk) : undefined;
  if (!lists) {
    return undefined;
  }
  const counts = new Map<number, { total: number; inRange: number }>();
  for (const { channelId, start, count } of lists) {
    let inRange = 0;
    for (let i = 0; i < count; i++) {
      const logTime = view.getBigUint64(start + i * MESSAGE_INDEX_ENTRY, true);
      if (logTime >= startTime && logTime <= endTime) {
        inRange++;
      }
    }
    counts.set(channelId, { total: count, inRange });
  }
  return counts;
}

/** Time ranges of the runs of time-overlapping chunks, given chunks sorted by start time. */
function chunkRuns(chunks: readonly McapTypes.ChunkIndex[]): [bigint, bigint][] {
  const runs: [bigint, bigint][] = [];
  for (const { messageStartTime: start, messageEndTime: end } of chunks) {
    const last = runs[runs.length - 1];
    if (last && start <= last[1]) {
      last[1] = end > last[1] ? end : last[1];
    } else {
      runs.push([start, end]);
    }
  }
  return runs;
}

/**
 * Log times of the first and last message: from the statistics record, which is optional, or else
 * from the chunk indexes. Undefined if there is neither.
 */
export function getMessageTimeRange(
  reader: McapIndexedReader,
): { start: bigint; end: bigint } | undefined {
  if (reader.statistics) {
    return { start: reader.statistics.messageStartTime, end: reader.statistics.messageEndTime };
  }
  let range: { start: bigint; end: bigint } | undefined;
  for (const { messageStartTime, messageEndTime } of reader.chunkIndexes) {
    range = {
      start: range && range.start < messageStartTime ? range.start : messageStartTime,
      end: range && range.end > messageEndTime ? range.end : messageEndTime,
    };
  }
  return range;
}

/**
 * Writes a new MCAP file containing the messages of `reader` within a time range, keeping only
 * selected topics, optionally renaming them and decimating them.
 *
 * Channel and schema ids are preserved, so chunks that lie fully in the range and contain only
 * kept, undecimated channels are copied as-is without decompressing them. Other chunks are
 * filtered record by record via `processChunk`. Message payloads are never decoded, so this
 * works for every message encoding.
 *
 * When the start is trimmed, earlier messages of kept static transform topics are read through
 * `reader` (which must be able to decompress the file's chunks) and written at `startTime`.
 */
export async function exportMcap(
  reader: McapIndexedReader,
  readable: McapTypes.IReadable,
  writable: IWritable,
  options: ExportMcapOptions,
): Promise<ExportMcapResult> {
  const { topics, signal, onProgress } = options;
  const outputCompression = options.compression ?? "zstd";
  const outputChunkCompression = outputCompression === "zstd" ? "zstd" : "";
  const startTime = options.startTime ?? 0n;
  const endTime = options.endTime ?? MAX_TIME;
  const messageRange = getMessageTimeRange(reader);
  const isFullRange =
    messageRange == undefined || (startTime <= messageRange.start && endTime >= messageRange.end);

  let processChunk = options.processChunk;
  if (!processChunk) {
    const deps = await loadRewriteChunkDeps();
    processChunk = async (job) => rewriteChunk(job, deps);
  }
  const concurrency = Math.max(1, options.concurrency ?? 1);

  let position = 0n;
  const builder = new McapRecordBuilder();
  const flush = async () => {
    if (builder.length > 0) {
      await writable.write(builder.buffer);
      position += BigInt(builder.length);
      builder.reset();
    }
  };

  builder.writeMagic();
  builder.writeHeader({ profile: reader.header.profile, library: "Digitalis" });

  // Kept channels keep their ids, so copied chunks stay valid.
  const keptChannels = new Map<number, McapTypes.Channel>();
  const keptSchemas = new Map<number, McapTypes.Schema>();
  // Decimation counts per input topic, since one topic can span several channels.
  const jobChannels = new Map<number, { topic: string; everyNth: number }>();
  for (const channel of reader.channelsById.values()) {
    const topicOptions = topics.get(channel.topic);
    if (!topicOptions) {
      continue;
    }
    keptChannels.set(channel.id, { ...channel, topic: topicOptions.outputTopic ?? channel.topic });
    jobChannels.set(channel.id, {
      topic: channel.topic,
      everyNth: Math.max(1, Math.floor(topicOptions.everyNth ?? 1)),
    });
    const schema = reader.schemasById.get(channel.schemaId);
    if (schema) {
      keptSchemas.set(schema.id, schema);
    }
  }
  keptSchemas.forEach((schema) => builder.writeSchema(schema));
  keptChannels.forEach((channel) => builder.writeChannel(channel));
  const decimating = [...jobChannels.values()].some((channel) => channel.everyNth > 1);

  const chunkIndexes: McapTypes.ChunkIndex[] = [];
  const channelMessageCounts = new Map<number, bigint>();
  let messageCount = 0;
  let messageStartTime: bigint | undefined;
  let messageEndTime = 0n;

  const writeChunk = async (result: ChunkResult) => {
    await flush();
    const chunkStartOffset = position;
    await writable.write(result.bytes);
    position += BigInt(result.bytes.byteLength);
    chunkIndexes.push({
      messageStartTime: result.messageStartTime,
      messageEndTime: result.messageEndTime,
      chunkStartOffset,
      chunkLength: result.chunkLength,
      messageIndexOffsets: new Map(
        [...result.messageIndexOffsets].map(([id, offset]) => [id, chunkStartOffset + offset]),
      ),
      messageIndexLength: result.messageIndexLength,
      compression: result.compression,
      compressedSize: result.compressedSize,
      uncompressedSize: result.uncompressedSize,
    });
    for (const [id, count] of result.channelMessageCounts) {
      channelMessageCounts.set(id, (channelMessageCounts.get(id) ?? 0n) + BigInt(count));
      messageCount += count;
    }
    if (messageStartTime == undefined || result.messageStartTime < messageStartTime) {
      messageStartTime = result.messageStartTime;
    }
    if (result.messageEndTime > messageEndTime) {
      messageEndTime = result.messageEndTime;
    }
  };

  // Static transforms are usually published once, at the start of a recording: a clip starting
  // later would have none and its frames wouldn't resolve. Every earlier message of a kept static
  // transform topic is carried to the clip start (each may add transforms). Moving them, rather
  // than keeping their log times, keeps the clip's time range, and players deliver them on load.
  const staticTopics = [...new Set([...jobChannels.values()].map(({ topic }) => topic))].filter(
    defaultIsStaticTransformTopic,
  );
  if (startTime > 0n && startTime <= endTime && staticTopics.length > 0) {
    // Never decimated: dropping one could lose transforms.
    const channels = new Map(
      [...jobChannels].map(([id, channel]) => [id, { ...channel, everyNth: 1 }]),
    );
    const records = new McapRecordBuilder();
    const flushHistory = async () => {
      if (records.length === 0) {
        return;
      }
      const result = await processChunk({
        records: records.buffer,
        compression: "",
        uncompressedSize: BigInt(records.length),
        uncompressedCrc: 0,
        startTime,
        endTime: startTime,
        channels,
        topicCounters: new Map(),
        outputCompression,
      });
      records.reset();
      if (result && result.bytes.byteLength > 0) {
        await writeChunk(result);
      }
    };
    // Read one run of time-overlapping chunks at a time, so cancellation is noticed between them
    // even when a chunk without message indexes has to be scanned and holds no static message.
    // Runs don't overlap in time, so together they yield each message once and in order.
    for (const [runStart, runEnd] of chunkRuns(reader.chunksInTimeRange(0n, startTime - 1n))) {
      signal?.throwIfAborted();
      for await (const message of reader.readMessages({
        topics: staticTopics,
        startingAt: runStart,
        endingAt: runEnd < startTime ? runEnd : startTime - 1n,
      })) {
        signal?.throwIfAborted();
        records.writeMessage({ ...message, logTime: startTime });
        if (records.length >= HISTORY_BATCH_BYTES) {
          await flushHistory();
        }
      }
    }
    await flushHistory();
  }

  const chunks = reader.chunkIndexes
    .filter((chunk) => chunk.messageEndTime >= startTime && chunk.messageStartTime <= endTime)
    .sort((a, b) => (a.chunkStartOffset < b.chunkStartOffset ? -1 : 1));
  const totalBytes = Math.max(
    1,
    chunks.reduce((sum, chunk) => sum + Number(chunk.compressedSize), 0),
  );
  let doneBytes = 0;

  // Chunks are processed concurrently but written in file order.
  const inFlight: Promise<{ result?: ChunkResult; size: number }>[] = [];
  const writeNext = async () => {
    const { result, size } = await inFlight.shift()!;
    if (result && result.bytes.byteLength > 0) {
      await writeChunk(result);
    }
    doneBytes += size;
    onProgress?.(doneBytes / totalBytes);
  };
  const topicCounters = new Map<string, number>();
  const addToCounters = (seen: Iterable<[string, number]>) => {
    for (const [topic, count] of seen) {
      topicCounters.set(topic, (topicCounters.get(topic) ?? 0) + count);
    }
  };

  for (const chunk of chunks) {
    signal?.throwIfAborted();
    const chunkChannels = [...chunk.messageIndexOffsets.keys()];
    const hasIndexes = chunkChannels.length > 0;
    const size = Number(chunk.compressedSize);
    if (hasIndexes && !chunkChannels.some((id) => keptChannels.has(id))) {
      doneBytes += size;
      continue;
    }

    while (inFlight.length >= concurrency * 2) {
      await writeNext();
    }

    const bytes = await readable.read(
      chunk.chunkStartOffset,
      chunk.chunkLength + chunk.messageIndexLength,
    );
    // Undefined for a damaged index too: the chunk is rewritten then, which rebuilds it
    const readCounts = countIndexedMessages(
      bytes.subarray(Number(chunk.chunkLength)),
      chunk,
      startTime,
      endTime,
    );

    const isDataDamaged =
      hasIndexes &&
      !readCounts &&
      (await checkChunk(readable, await loadDecompressHandlers(), {
        ...chunk,
        messageIndexLength: 0n,
      })) != undefined;
    // If its data is damaged too, it is copied if possible, with its CRC, so readers report that
    const indexCounts = isDataDamaged
      ? new Map<number, { total: number; inRange: number }>()
      : readCounts;

    // A chunk may embed Channel records. A renamed channel's embedded record would still carry
    // the old topic, so such chunks are rewritten, which drops embedded records.
    const copyAsIs =
      indexCounts != undefined &&
      chunk.messageStartTime >= startTime &&
      chunk.messageEndTime <= endTime &&
      chunk.compression === outputChunkCompression &&
      chunkChannels.every((id) => {
        const jobChannel = jobChannels.get(id);
        return jobChannel?.everyNth === 1 && keptChannels.get(id)?.topic === jobChannel.topic;
      });
    if (copyAsIs) {
      inFlight.push(
        Promise.resolve({
          size,
          result: {
            bytes,
            chunkLength: chunk.chunkLength,
            messageIndexOffsets: new Map(
              [...chunk.messageIndexOffsets].map(([id, offset]) => [
                id,
                offset - chunk.chunkStartOffset,
              ]),
            ),
            messageIndexLength: chunk.messageIndexLength,
            messageStartTime: chunk.messageStartTime,
            messageEndTime: chunk.messageEndTime,
            compression: chunk.compression,
            compressedSize: chunk.compressedSize,
            uncompressedSize: chunk.uncompressedSize,
            channelMessageCounts: new Map(
              [...indexCounts].map(([id, counts]) => [id, counts.total]),
            ),
            topicSeen: new Map(),
          },
        }),
      );
      continue;
    }

    // Decimation needs per-topic counts from all earlier chunks. Message indexes give them
    // up front; without indexes, earlier chunks must finish first.
    const sequential = decimating && !indexCounts;
    if (sequential) {
      while (inFlight.length > 0) {
        await writeNext();
      }
    }
    // Parsed rather than taken from the end: other bytes may follow the records
    const record = parseRecord(
      new McapByteReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
    );
    if (record?.type !== "Chunk") {
      throw new Error(`No chunk at offset ${chunk.chunkStartOffset}`);
    }
    const job: ChunkJob = {
      // A copy, so the records can be transferred to a worker on their own.
      records: record.records,
      compression: chunk.compression,
      uncompressedSize: chunk.uncompressedSize,
      uncompressedCrc: record.uncompressedCrc,
      startTime,
      endTime,
      channels: jobChannels,
      topicCounters: new Map(topicCounters),
      outputCompression,
    };
    if (decimating && indexCounts) {
      addToCounters(
        [...indexCounts].flatMap(([id, counts]): [string, number][] => {
          const jobChannel = jobChannels.get(id);
          return jobChannel ? [[jobChannel.topic, counts.inRange]] : [];
        }),
      );
    }
    const pending = processChunk(job).then((result) => {
      if (sequential && result) {
        addToCounters(result.topicSeen);
      }
      return { result, size };
    });
    // Rejections are handled when the promise is awaited in order; avoid unhandled warnings.
    pending.catch(() => {});
    inFlight.push(pending);
    if (sequential) {
      await writeNext();
    }
  }
  while (inFlight.length > 0) {
    await writeNext();
  }

  const attachmentIndexes: McapTypes.AttachmentIndex[] = [];
  if (options.includeAttachments === true) {
    // A full-range export keeps attachments outside the first and last message times too.
    for await (const attachment of reader.readAttachments(
      isFullRange ? {} : { startingAt: startTime, endingAt: endTime },
    )) {
      signal?.throwIfAborted();
      await flush();
      const offset = position;
      const length = builder.writeAttachment(attachment);
      attachmentIndexes.push({
        offset,
        length,
        logTime: attachment.logTime,
        createTime: attachment.createTime,
        dataSize: BigInt(attachment.data.byteLength),
        name: attachment.name,
        mediaType: attachment.mediaType,
      });
    }
  }
  const metadataIndexes: McapTypes.MetadataIndex[] = [];
  if (options.includeMetadata === true) {
    for await (const metadata of reader.readMetadata({
      // Reported when the file was opened
      onCorrupt: () => {},
    })) {
      await flush();
      const offset = position;
      const length = builder.writeMetadata(metadata);
      metadataIndexes.push({ offset, length, name: metadata.name });
    }
  }
  signal?.throwIfAborted();

  builder.writeDataEnd({ dataSectionCrc: 0 });
  await flush();

  // Summary section: one group per record type, each located by a SummaryOffset.
  const summaryStart = position;
  const summaryOffsets: McapTypes.SummaryOffset[] = [];
  const writeGroup = async (groupOpcode: Opcode, write: () => void) => {
    write();
    if (builder.length > 0) {
      summaryOffsets.push({
        groupOpcode,
        groupStart: position,
        groupLength: BigInt(builder.length),
      });
    }
    await flush();
  };
  await writeGroup(Opcode.SCHEMA, () => {
    keptSchemas.forEach((schema) => builder.writeSchema(schema));
  });
  await writeGroup(Opcode.CHANNEL, () => {
    keptChannels.forEach((channel) => builder.writeChannel(channel));
  });
  await writeGroup(Opcode.STATISTICS, () => {
    builder.writeStatistics({
      messageCount: BigInt(messageCount),
      schemaCount: keptSchemas.size,
      channelCount: keptChannels.size,
      attachmentCount: attachmentIndexes.length,
      metadataCount: metadataIndexes.length,
      chunkCount: chunkIndexes.length,
      messageStartTime: messageStartTime ?? 0n,
      messageEndTime,
      channelMessageCounts,
    });
  });
  await writeGroup(Opcode.CHUNK_INDEX, () => {
    chunkIndexes.forEach((index) => builder.writeChunkIndex(index));
  });
  await writeGroup(Opcode.ATTACHMENT_INDEX, () => {
    attachmentIndexes.forEach((index) => builder.writeAttachmentIndex(index));
  });
  await writeGroup(Opcode.METADATA_INDEX, () => {
    metadataIndexes.forEach((index) => builder.writeMetadataIndex(index));
  });
  const summaryOffsetStart = position;
  summaryOffsets.forEach((offset) => builder.writeSummaryOffset(offset));
  builder.writeFooter({ summaryStart, summaryOffsetStart, summaryCrc: 0 });
  builder.writeMagic();
  await flush();

  onProgress?.(1);
  return { messageCount };
}

/**
 * Log times of every message per channel, sorted, read from the chunks' message indexes without
 * decompressing anything. Undefined if some chunk has no message index, or a damaged one.
 */
export async function readMessageTimes(
  reader: McapIndexedReader,
  readable: McapTypes.IReadable,
): Promise<Map<number, BigUint64Array> | undefined> {
  if (reader.chunkIndexes.some((chunk) => chunk.messageIndexOffsets.size === 0)) {
    return undefined;
  }
  // Many small reads; issue them in parallel batches rather than one at a time.
  const BATCH = 64;
  const indexBytes: Uint8Array[] = [];
  for (let i = 0; i < reader.chunkIndexes.length; i += BATCH) {
    const batch = await Promise.all(
      reader.chunkIndexes
        .slice(i, i + BATCH)
        .map(
          async (chunk) =>
            await readable.read(
              chunk.chunkStartOffset + chunk.chunkLength,
              chunk.messageIndexLength,
            ),
        ),
    );
    for (const bytes of batch) {
      indexBytes.push(bytes);
    }
  }
  const perChannel = new Map<number, bigint[]>();
  for (const [i, bytes] of indexBytes.entries()) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const lists = messageIndexLists(view, reader.chunkIndexes[i]!);
    if (!lists) {
      return undefined;
    }
    for (const { channelId, start, count } of lists) {
      let times = perChannel.get(channelId);
      if (!times) {
        times = [];
        perChannel.set(channelId, times);
      }
      for (let entry = 0; entry < count; entry++) {
        times.push(view.getBigUint64(start + entry * MESSAGE_INDEX_ENTRY, true));
      }
    }
  }
  return new Map([...perChannel].map(([id, times]) => [id, BigUint64Array.from(times).sort()]));
}

/**
 * Messages of `topic` that {@link exportMcap} carries to a trimmed `startTime`: all earlier ones
 * of a static transform topic, never decimated. 0 for other topics. `channelTimes` are the
 * topic's channels' message times from {@link readMessageTimes}.
 */
export function countCarriedMessages(
  topic: string,
  channelTimes: Iterable<BigUint64Array>,
  startTime: bigint,
  endTime: bigint,
): number {
  if (startTime <= 0n || startTime > endTime || !defaultIsStaticTransformTopic(topic)) {
    return 0;
  }
  let count = 0;
  for (const times of channelTimes) {
    count += countTimesInRange(times, 0n, startTime - 1n);
  }
  return count;
}

/** Number of sorted `times` in [start, end]. */
export function countTimesInRange(times: BigUint64Array, start: bigint, end: bigint): number {
  /** Index of the first time for which `isAfter` holds. */
  const partition = (isAfter: (time: bigint) => boolean) => {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (isAfter(times[mid]!)) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    return lo;
  };
  return partition((time) => time > end) - partition((time) => time >= start);
}
