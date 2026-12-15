// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Writes one live session to an MCAP file in the origin private file system. A sync access handle
// writes in place, so every chunk is in the file as soon as it is written: after a crash the file
// is a valid MCAP without index (readable from the start), after `stop()` a regular indexed one.

import * as Comlink from "@foxglove/comlink";

import { McapWriter, type McapTypes } from "@digitalis/mcap-core";
import { loadRewriteChunkDeps } from "@digitalis/mcap-support";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { DeserializingIterableSource } from "@digitalis/suite-base/players/IterablePlayer/DeserializingIterableSource";
import { McapIterableSource } from "@digitalis/suite-base/players/IterablePlayer/Mcap/McapIterableSource";

import { zstdIfSmaller } from "./compressChunk";
import {
  type FileReader,
  LiveRecordingFiles,
  openGrowing,
  type RecordedFile,
} from "./liveRecordingFiles";
import { LIVE_RECORDINGS_DIR, findLiveRecording, liveRecordingLockName } from "./liveRecordings";

/** fsync on this cadence; a reload keeps what was written even without it. */
const FLUSH_INTERVAL_MS = 1000;
/**
 * Messages reach the file a chunk at a time: a chunk is written once it reaches this size, or
 * once it is CHUNK_MAX_AGE_MS old, whichever comes first.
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
  file: RecordedFile;
  /** Log time of the first message in the chunk being built. */
  openChunkStartNs?: bigint;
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
/** Every file this worker recorded, for reading older data back. */
const recorded = new LiveRecordingFiles(async (file) =>
  session?.file === file ? await openWritten(session) : await openFinished(file.name),
);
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
    const recordedFile: RecordedFile = { name };
    recorded.files.push(recordedFile);
    session = {
      name,
      file: recordedFile,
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
            await flushOpenChunk();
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
}

/** Returns the size of the file so far and the oldest log time that can be read back. */
async function append(
  messages: RecorderMessage[],
): Promise<{ size: number; startNs: bigint | undefined }> {
  if (!session) {
    return { size: 0, startNs: recorded.oldestNs() };
  }
  for (const msg of messages) {
    const channelId = session.channelIds.get(msg.channel);
    if (channelId != undefined) {
      const chunks = session.writer.statistics?.chunkCount;
      session.file.startNs ??= msg.logTime;
      session.openChunkStartNs ??= msg.logTime;
      session.chunkOpenedAt ??= performance.now();
      await session.writer.addMessage({
        channelId,
        sequence: msg.sequence,
        logTime: msg.logTime,
        publishTime: msg.publishTime,
        data: msg.data,
      });
      if (session.writer.statistics?.chunkCount !== chunks) {
        session.openChunkStartNs = undefined; // full: written with this message
        session.chunkOpenedAt = undefined;
      }
      session.messageCount++;
    }
  }
  return { size: session.size(), startNs: recorded.oldestNs() };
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
      await current.writer.end();
      current.handle.flush();
    }
  } finally {
    // Opened again as a finished file when next read
    await recorded.close(current.file);
    current.handle.close();
    if (current.messageCount === 0) {
      // Nothing to open in a recording without messages.
      await current.dir.removeEntry(current.name).catch(() => {});
      recorded.files = recorded.files.filter((file) => file !== current.file);
    }
    current.releaseLock();
  }
}

/** The file being written, read through its sync access handle. */
async function openWritten(current: Session): Promise<FileReader> {
  const { decompressHandlers } = await deps;
  const readable: McapTypes.IReadable = {
    size: async () => BigInt(current.handle.getSize()),
    read: async (offset, length) => {
      const bytes = new Uint8Array(Number(length));
      current.handle.read(bytes, { at: Number(offset) });
      return bytes;
    },
  };
  return await openGrowing(readable, decompressHandlers, async (endNs) => {
    // Only a read that reaches the open chunk needs it on disk; read-ahead into older data doesn't.
    if (
      session === current &&
      current.openChunkStartNs != undefined &&
      endNs >= current.openChunkStartNs
    ) {
      await flushOpenChunk();
    }
  });
}

/** A finished file, wherever it is now; undefined if it can't be found right now. */
async function openFinished(name: string): Promise<FileReader | undefined> {
  const file = await findLiveRecording(name);
  if (!file) {
    return undefined;
  }
  const mcap = new McapIterableSource({ type: "file", file });
  const source = new DeserializingIterableSource(mcap);
  await source.initialize();
  return {
    source,
    terminate: async () => {
      await mcap.terminate();
    },
  };
}

/** Writes the chunk being built, so a read sees its messages. */
async function flushOpenChunk(): Promise<void> {
  if (session?.openChunkStartNs != undefined) {
    await session.writer.flushChunk();
    session.openChunkStartNs = undefined;
    session.chunkOpenedAt = undefined;
  }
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
  read: async (...args: Parameters<LiveRecordingFiles["read"]>) =>
    await serial(async () => await recorded.read(...args)),
  backfill: async (...args: Parameters<LiveRecordingFiles["backfill"]>) =>
    await serial(async () => await recorded.backfill(...args)),
  dropFiles: async (names: string[]) => await serial(async () => await recorded.drop(names)),
  /**
   * Finish the file being written and stop reading back what was recorded so far, e.g. after the
   * clock was reset. One call, so a file started after it is kept.
   */
  forget: async () => {
    await serial(async () => {
      await stop();
      await recorded.clear();
    });
  },
};

export type LiveRecorderWorker = typeof api;

Comlink.expose(api);
