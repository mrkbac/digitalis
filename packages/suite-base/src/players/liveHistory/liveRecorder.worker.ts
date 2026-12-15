// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Writes one live session to an MCAP file in the origin private file system. A sync access handle
// writes in place, so every chunk is in the file as soon as it is written: after a crash the file
// is a valid MCAP without index (readable from the start), after `stop()` a regular indexed one.

import * as Comlink from "@foxglove/comlink";

import { McapWriter } from "@digitalis/mcap-core";
import { loadRewriteChunkDeps } from "@digitalis/mcap-support";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";

import { zstdIfSmaller } from "./compressChunk";
import { LiveRecordingIndex, type RecordedMessage } from "./liveRecordingIndex";
import { LIVE_RECORDINGS_DIR, findLiveRecording, liveRecordingLockName } from "./liveRecordings";

/** fsync on this cadence; a reload keeps what was written even without it. */
const FLUSH_INTERVAL_MS = 1000;
/**
 * Messages reach the file a chunk at a time, so a crash loses at most this much. Smaller than the
 * default 1 MiB so slow streams land on disk sooner.
 * Bounded by size, not time: McapWriter has no call to end a chunk early.
 */
const CHUNK_SIZE = 256 * 1024;
/**
 * A chunk is written once it is this old even if it isn't full: until then its messages are only
 * in memory, so a crash loses at most this much (plus the flush interval and the main thread's
 * batch). Without it a slow stream fills a chunk in minutes.
 */
const CHUNK_MAX_AGE_MS = 5000;

export type RecorderChannel = {
  topic: string;
  messageEncoding: string;
  schema: { name: string; encoding: string; data: Uint8Array };
};

export type RecorderMessage = {
  channel: number;
  logTime: bigint;
  publishTime: bigint;
  sequence: number;
  data: Uint8Array;
};

/** Recorded with each file as MCAP metadata: what the session was connected to. */
export const LIVE_SOURCE_METADATA = "lichtblick.live_source";

type Session = {
  name: string;
  /** Its id in `index`. */
  file: number;
  /** Channels with a message in the chunk being built. */
  openChunkChannels: Set<number>;
  /** Log time of the first message in the chunk being built. */
  openChunkStartNs?: bigint;
  /** Chunks of the writer already in `index`. */
  indexedChunks: number;
  dir: FileSystemDirectoryHandle;
  handle: FileSystemSyncAccessHandle;
  /** Messages written; a file that ends without any is deleted. */
  messageCount: number;
  /** Bytes written to the file so far. */
  size: () => number;
  writer: McapWriter;
  /** When the chunk being built got its first message. */
  chunkOpenedAt?: number;
  channelIds: Map<number, number>;
  schemaIds: Map<string, number>;
  flushTimer: ReturnType<typeof setInterval>;
  releaseLock: () => void;
};

const deps = loadRewriteChunkDeps();
const compressZstd = deps.then(({ compressZstd: compress }) => compress);

let session: Session | undefined;
/** Every chunk written by this worker, in every file, for reading older data back. */
const index = new LiveRecordingIndex();
// Calls are queued: the writer must see them one at a time, in order.
let queue = Promise.resolve();
async function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run);
  queue = result.then(
    () => {},
    () => {},
  );
  return await result;
}

async function start(name: string, profile: string, source: Record<string, string>): Promise<void> {
  const compress = await compressZstd;
  let releaseLock!: () => void;
  // Never wait for or take over a recording that is in use, and never overwrite one.
  const locked = new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request(liveRecordingLockName(name), { ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(new Error(`Recording ${name} is already in use`));
          return;
        }
        // Assigned before resolve(), so the caller can always release.
        const held = new Promise<void>((release) => {
          releaseLock = release;
        });
        resolve();
        await held;
      })
      .catch(reject);
  });
  await locked;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(LIVE_RECORDINGS_DIR, { create: true });
    const exists = await dir.getFileHandle(name).then(
      () => true,
      () => false,
    );
    if (exists) {
      throw new Error(`Recording ${name} already exists`);
    }
    const file = await dir.getFileHandle(name, { create: true });
    const handle = await file.createSyncAccessHandle();
    let position = 0n;
    let flushed = 0n;
    const writer = new McapWriter({
      writable: {
        position: () => position,
        write: async (buffer) => {
          handle.write(buffer, { at: Number(position) });
          position += BigInt(buffer.byteLength);
        },
      },
      chunkSize: CHUNK_SIZE,
      compressChunk: zstdIfSmaller(compress),
    });
    await writer.start({ profile, library: `${APP_CONFIG.productName} live recording` });
    await writer.addMetadata({
      name: LIVE_SOURCE_METADATA,
      metadata: new Map(Object.entries(source)),
    });
    session = {
      name,
      file: index.addFile(name),
      openChunkChannels: new Set(),
      indexedChunks: 0,
      dir,
      handle,
      messageCount: 0,
      size: () => Number(position),
      writer,
      channelIds: new Map(),
      schemaIds: new Map(),
      flushTimer: setInterval(() => {
        void serial(async () => {
          const current = session;
          if (current?.writer !== writer) {
            return; // stopped meanwhile
          }
          if (
            current.chunkOpenedAt != undefined &&
            performance.now() - current.chunkOpenedAt >= CHUNK_MAX_AGE_MS
          ) {
            await writer.flushChunk();
            indexWrittenChunks(current);
          }
          // Nothing written since the last fsync: don't wake the disk.
          if (position !== flushed) {
            const target = position;
            handle.flush();
            // Only after it succeeded: a failed flush is retried on the next tick.
            flushed = target;
          }
        }).catch(() => {
          // A failed write fails the writer: the next append reports it.
        });
      }, FLUSH_INTERVAL_MS),
      releaseLock,
    };
  } catch (error) {
    releaseLock();
    throw error;
  }
}

async function addChannel(key: number, channel: RecorderChannel): Promise<void> {
  if (!session) {
    return;
  }
  const { schema } = channel;
  // Base64, not text: binary descriptors (protobuf) must not collide after lossy decoding.
  const schemaKey = `${schema.encoding}\0${schema.name}\0${schema.data.toBase64()}`;
  let schemaId = session.schemaIds.get(schemaKey);
  if (schemaId == undefined) {
    schemaId = await session.writer.registerSchema(schema);
    session.schemaIds.set(schemaKey, schemaId);
  }
  const channelId = await session.writer.registerChannel({
    topic: channel.topic,
    messageEncoding: channel.messageEncoding,
    schemaId,
    metadata: new Map(),
  });
  session.channelIds.set(key, channelId);
  index.addChannel(session.file, channelId, channel.topic);
}

/** Adds the chunks the writer wrote since the last call to the index. */
function indexWrittenChunks(current: Session): void {
  const chunks = current.writer.chunkIndexes;
  for (; current.indexedChunks < chunks.length; current.indexedChunks++) {
    index.addChunk(current.file, chunks[current.indexedChunks]!, current.openChunkChannels);
    current.openChunkChannels = new Set();
    current.openChunkStartNs = undefined;
    current.chunkOpenedAt = undefined;
  }
}

/** Returns the size of the file so far and the oldest log time that can be read back. */
async function append(
  messages: RecorderMessage[],
): Promise<{ size: number; startNs: bigint | undefined }> {
  if (!session) {
    return { size: 0, startNs: oldestNs() };
  }
  for (const msg of messages) {
    const channelId = session.channelIds.get(msg.channel);
    if (channelId != undefined) {
      session.openChunkChannels.add(channelId);
      session.openChunkStartNs ??= msg.logTime;
      session.chunkOpenedAt ??= performance.now();
      await session.writer.addMessage({
        channelId,
        sequence: msg.sequence,
        logTime: msg.logTime,
        publishTime: msg.publishTime,
        data: msg.data,
      });
      session.messageCount++;
      indexWrittenChunks(session);
    }
  }
  return { size: session.size(), startNs: oldestNs() };
}

async function stop(): Promise<void> {
  const current = session;
  session = undefined;
  if (!current) {
    return;
  }
  clearInterval(current.flushTimer);
  try {
    if (current.messageCount > 0) {
      await current.writer.flushChunk();
      indexWrittenChunks(current);
      await current.writer.end();
      current.handle.flush();
    }
  } finally {
    current.handle.close();
    if (current.messageCount === 0) {
      // Nothing to open in a recording without messages.
      await current.dir.removeEntry(current.name).catch(() => {});
      index.dropFile(current.file);
    }
    current.releaseLock();
  }
}

/** The bytes of a chunk record: from the file being written, or a finished one wherever it is. */
async function readChunk(file: number, offset: bigint, length: bigint): Promise<Uint8Array> {
  const bytes = new Uint8Array(Number(length));
  if (session?.file === file) {
    session.handle.read(bytes, { at: Number(offset) });
    return bytes;
  }
  const found = await findLiveRecording(index.fileName(file));
  if (!found) {
    // Deleted, e.g. to fit the disk budget: the range now starts after it.
    index.dropFile(file);
    throw new RecordingGone();
  }
  return new Uint8Array(await found.slice(Number(offset), Number(offset + length)).arrayBuffer());
}

class RecordingGone extends Error {}

async function readChunkUnlessGone(chunk: {
  file: number;
  index: { chunkStartOffset: bigint; chunkLength: bigint };
}): Promise<Uint8Array | undefined> {
  try {
    return await readChunk(chunk.file, chunk.index.chunkStartOffset, chunk.index.chunkLength);
  } catch (error) {
    if (error instanceof RecordingGone) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Writes the chunk being built if it has messages up to `untilNs`, so a read sees them. Not
 * otherwise: scrubbing would cut many tiny chunks.
 */
async function flushOpenChunk(untilNs?: bigint): Promise<void> {
  const startNs = session?.openChunkStartNs;
  if (session && startNs != undefined && (untilNs == undefined || startNs <= untilNs)) {
    await session.writer.flushChunk();
    indexWrittenChunks(session);
  }
}

/** A page of {@link read}: continue from `next`, if set. */
export type RecordedPage = { messages: RecordedMessage[]; next?: number };

/**
 * Messages in [startNs, endNs] on `topics` (every topic when undefined), in pages of about
 * `maxBytes` so the caller never holds more than that: start with `from` 0, then pass `next`.
 * Chunks of files deleted meanwhile (evicted) are skipped.
 */
async function read(
  startNs: bigint,
  endNs: bigint,
  topics: string[] | undefined,
  from: number,
  maxBytes: number,
): Promise<RecordedPage> {
  if (from === 0) {
    await flushOpenChunk(endNs);
  }
  const { decompressHandlers } = await deps;
  const wanted = topics && new Set(topics);
  const messages: RecordedMessage[] = [];
  let bytes = 0;
  for (const chunk of index.chunksInRange(startNs, endNs, wanted, from)) {
    if (bytes >= maxBytes) {
      return { messages, next: chunk.seq };
    }
    const data = await readChunkUnlessGone(chunk);
    if (!data) {
      continue;
    }
    for (const msg of index.messages(chunk, data, decompressHandlers, {
      startNs,
      endNs,
      topics: wanted,
    })) {
      messages.push(msg);
      bytes += msg.data.byteLength;
    }
  }
  return { messages };
}

/**
 * For a seek to `atNs`: per topic, its messages at or before `atNs` in the last chunk that has
 * one, newest last. The caller picks the latest per topic (or per transform frame).
 */
async function backfill(atNs: bigint, topics: string[]): Promise<RecordedMessage[]> {
  await flushOpenChunk(atNs);
  const { decompressHandlers } = await deps;
  const wanted = new Set(topics);
  const result: RecordedMessage[] = [];
  for (const chunk of index.backfillChunks(atNs, wanted)) {
    const data = await readChunkUnlessGone(chunk);
    if (data) {
      result.push(
        ...index.messages(chunk, data, decompressHandlers, {
          startNs: 0n,
          endNs: atNs,
          topics: wanted,
        }),
      );
    }
  }
  return result.sort((a, b) => (a.logTime < b.logTime ? -1 : a.logTime > b.logTime ? 1 : 0));
}

/** Oldest log time that can be read back, including the chunk being built (a read writes it). */
function oldestNs(): bigint | undefined {
  return index.startNs() ?? session?.openChunkStartNs;
}

/** Drops finished files that were deleted meanwhile; returns the oldest recorded log time. */
async function prune(): Promise<bigint | undefined> {
  for (const file of index.files()) {
    if (file !== session?.file && !(await findLiveRecording(index.fileName(file)))) {
      index.dropFile(file);
    }
  }
  return oldestNs();
}

const api = {
  start: async (name: string, profile: string, source: Record<string, string>) => {
    await serial(async () => {
      await start(name, profile, source);
    });
  },
  addChannel: async (key: number, channel: RecorderChannel) => {
    await serial(async () => {
      await addChannel(key, channel);
    });
  },
  append: async (messages: RecorderMessage[]) => await serial(async () => await append(messages)),
  stop: async () => {
    await serial(stop);
  },
  read: async (...args: Parameters<typeof read>) => await serial(async () => await read(...args)),
  backfill: async (atNs: bigint, topics: string[]) =>
    await serial(async () => await backfill(atNs, topics)),
  prune: async () => await serial(prune),
  /** Forget what was recorded so far for reading back, e.g. after the clock was reset. */
  forget: async () => {
    await serial(async () => {
      // Its messages too: the chunk being built holds some from before
      await flushOpenChunk();
      index.clear();
    });
  },
};

export type LiveRecorderWorker = typeof api;

Comlink.expose(api);
