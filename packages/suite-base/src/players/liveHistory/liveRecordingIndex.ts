// SPDX-License-Identifier: MPL-2.0

import { McapByteReader, decompressChunk, parseRecord, type McapTypes } from "@digitalis/mcap-core";

/** A message read back from a live recording, still serialized. */
export type RecordedMessage = {
  topic: string;
  /** When it was received. */
  logTime: bigint;
  /** The server's time for it. */
  publishTime: bigint;
  data: Uint8Array;
};

type IndexedChunk = {
  /** Increases by one per chunk added; stays when other chunks are dropped. */
  seq: number;
  file: number;
  index: McapTypes.ChunkIndex;
  /** Channel ids (of its file) with a message in the chunk. */
  channels: ReadonlySet<number>;
};

/**
 * Where the messages of one live session are on disk: every chunk of every file the recorder
 * wrote, with its time range and channels, so older ranges can be read back without keeping them in
 * memory. A chunk index is a few dozen bytes per chunk of up to 256 KiB, so this stays small even
 * for long sessions. Chunks are added in receive-time order.
 */
export class LiveRecordingIndex {
  #files: { name: string; topics: Map<number, string> }[] = [];
  #chunks: IndexedChunk[] = [];
  #nextSeq = 0;

  /** Returns the file's id. */
  public addFile(name: string): number {
    this.#files.push({ name, topics: new Map() });
    return this.#files.length - 1;
  }

  public fileName(file: number): string {
    return this.#files[file]!.name;
  }

  public addChannel(file: number, channelId: number, topic: string): void {
    this.#files[file]!.topics.set(channelId, topic);
  }

  public addChunk(file: number, index: McapTypes.ChunkIndex, channels: ReadonlySet<number>): void {
    this.#chunks.push({ seq: this.#nextSeq++, file, index, channels });
  }

  /** Forget a file's chunks, e.g. once it was evicted. */
  public dropFile(file: number): void {
    this.#chunks = this.#chunks.filter((chunk) => chunk.file !== file);
  }

  /** Files that still have chunks. */
  public files(): number[] {
    return [...new Set(this.#chunks.map((chunk) => chunk.file))];
  }

  /** Forget everything recorded so far, e.g. after the clock was reset. */
  public clear(): void {
    this.#chunks = [];
  }

  /** Log time of the oldest recorded message, undefined while nothing is recorded. */
  public startNs(): bigint | undefined {
    return this.#chunks[0]?.index.messageStartTime;
  }

  /**
   * The chunks, in order, that have a message in [startNs, endNs] on one of `topics` (every topic
   * when undefined), from the chunk with `seq` = `fromSeq` on.
   */
  public chunksInRange(
    startNs: bigint,
    endNs: bigint,
    topics: ReadonlySet<string> | undefined,
    fromSeq = 0,
  ): IndexedChunk[] {
    // ponytail: linear scan, ~4000 chunks per GiB; binary search on start time if it shows up
    return this.#chunks.filter(
      (chunk) =>
        chunk.seq >= fromSeq &&
        chunk.index.messageStartTime <= endNs &&
        chunk.index.messageEndTime >= startNs &&
        this.#hasTopic(chunk, topics),
    );
  }

  /** For each topic, the last chunk that has a message on it at or before `atNs`; deduplicated. */
  public backfillChunks(atNs: bigint, topics: ReadonlySet<string>): IndexedChunk[] {
    const missing = new Set(topics);
    const result: IndexedChunk[] = [];
    for (let i = this.#chunks.length - 1; i >= 0 && missing.size > 0; i--) {
      const chunk = this.#chunks[i]!;
      if (chunk.index.messageStartTime > atNs) {
        continue;
      }
      let wanted = false;
      for (const id of chunk.channels) {
        const topic = this.#files[chunk.file]!.topics.get(id);
        if (topic != undefined && missing.delete(topic)) {
          wanted = true;
        }
      }
      if (wanted) {
        result.push(chunk);
      }
    }
    return result.reverse();
  }

  /**
   * The messages in a chunk record (`bytes`, as read from the file at the chunk's offset) in
   * [startNs, endNs] on `topics` (every topic when undefined), in log time order.
   */
  public messages(
    chunk: IndexedChunk,
    bytes: Uint8Array,
    decompress: McapTypes.DecompressHandlers,
    { startNs, endNs, topics }: { startNs: bigint; endNs: bigint; topics?: ReadonlySet<string> },
  ): RecordedMessage[] {
    const record = parseRecord(
      new McapByteReader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)),
      true,
    );
    if (record?.type !== "Chunk") {
      throw new Error(`No chunk at offset ${chunk.index.chunkStartOffset}`);
    }
    const records = decompressChunk(decompress, record);
    const topicsById = this.#files[chunk.file]!.topics;
    const reader = new McapByteReader(
      new DataView(records.buffer, records.byteOffset, records.byteLength),
    );
    const result: RecordedMessage[] = [];
    for (let inner; (inner = parseRecord(reader, false)); ) {
      if (inner.type !== "Message" || inner.logTime < startNs || inner.logTime > endNs) {
        continue;
      }
      const topic = topicsById.get(inner.channelId);
      if (topic != undefined && (!topics || topics.has(topic))) {
        result.push({
          topic,
          logTime: inner.logTime,
          publishTime: inner.publishTime,
          // A copy: a view would carry the whole chunk to the main thread
          data: inner.data.slice(),
        });
      }
    }
    // Stable: messages at the same time keep the order they were received in
    return result.sort((a, b) => (a.logTime < b.logTime ? -1 : a.logTime > b.logTime ? 1 : 0));
  }

  #hasTopic(chunk: IndexedChunk, topics: ReadonlySet<string> | undefined): boolean {
    if (!topics) {
      return true;
    }
    const topicsById = this.#files[chunk.file]!.topics;
    for (const id of chunk.channels) {
      const topic = topicsById.get(id);
      if (topic != undefined && topics.has(topic)) {
        return true;
      }
    }
    return false;
  }
}
