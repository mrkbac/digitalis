// SPDX-FileCopyrightText: Copyright (c) Foxglove Technologies Inc
// SPDX-License-Identifier: MIT

import * as _ from "lodash-es";

import { Opcode } from "./constants.ts";
import type { ChunkIndex, IReadable } from "./types.ts";

/** Offset of the low 32 bits of a uint64 in a Uint32Array view of it (typed arrays use host order) */
const LO = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1 ? 0 : 1;
const HI = 1 - LO;

/**
 * Every message of one chunk (all channels), sorted by logTime with ties broken by message offset.
 * Parsed once from the chunk's MessageIndex records, so it can be cached and shared by every
 * `readMessages()` call, whatever its topics and time range.
 */
export class ChunkMessageIndex {
  public readonly logTimes: BigUint64Array;
  /** Message record offsets in the decompressed chunk */
  public readonly offsets: Float64Array;
  public readonly channelIds: Uint16Array;
  /** Bytes held, for cache budgets */
  public readonly byteLength: number;

  public constructor(logTimes: BigUint64Array, offsets: Float64Array, channelIds: Uint16Array) {
    this.logTimes = logTimes;
    this.offsets = offsets;
    this.channelIds = channelIds;
    this.byteLength = logTimes.byteLength + offsets.byteLength + channelIds.byteLength;
  }

  /** Parses a chunk's message index section (the MessageIndex records of all its channels). */
  public static parse(view: DataView, chunkIndex: ChunkIndex): ChunkMessageIndex {
    const lists = messageIndexLists(view, chunkIndex);
    if (!lists) {
      throw new Error(`Message index of chunk at offset ${chunkIndex.chunkStartOffset} is damaged`);
    }
    const total = lists.reduce((sum, { count }) => sum + count, 0);

    // Copy the entries out in file order, noting whether that order is sorted (one channel, or
    // channels that don't overlap in time)
    const logTimes = new BigUint64Array(total);
    const words = new Uint32Array(logTimes.buffer);
    const offsets = new Float64Array(total);
    const channelIds = new Uint16Array(total);
    let sorted = true;
    let i = 0;
    for (const { channelId, start, count } of lists) {
      for (let entry = start, end = start + count * 16; entry < end; entry += 16, i++) {
        words[2 * i + LO] = view.getUint32(entry, true);
        words[2 * i + HI] = view.getUint32(entry + 4, true);
        const offsetHi = view.getUint32(entry + 12, true);
        if (offsetHi >= 0x200000) {
          throw new Error(`Message offset at ${entry + 8} in message index is too large`);
        }
        offsets[i] = offsetHi * 0x100000000 + view.getUint32(entry + 8, true);
        channelIds[i] = channelId;
        if (sorted && i > 0 && compareEntries(words, offsets, i - 1, i) > 0) {
          sorted = false;
        }
      }
    }
    return ChunkMessageIndex.#sorted(logTimes, offsets, channelIds, chunkIndex, sorted);
  }

  /** Undefined if the index is damaged; the chunk's own records still say where its messages are. */
  public static tryParse(bytes: Uint8Array, chunkIndex: ChunkIndex): ChunkMessageIndex | undefined {
    try {
      return ChunkMessageIndex.parse(
        new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        chunkIndex,
      );
    } catch {
      return undefined;
    }
  }

  /**
   * Builds the index of a chunk without message indexes by scanning its decompressed records for
   * Message records, as the MCAP spec asks readers to do for such chunks.
   */
  public static scan(view: DataView, chunkIndex: ChunkIndex): ChunkMessageIndex {
    const logTimes: bigint[] = [];
    const offsets: number[] = [];
    const channelIds: number[] = [];
    let sorted = true;
    let pos = 0;
    while (view.byteLength - pos >= 9) {
      const opcode = view.getUint8(pos);
      const recordLength = view.getBigUint64(pos + 1, true);
      const start = pos + 9;
      if (recordLength > BigInt(view.byteLength - start)) {
        throw new Error(
          `Record at offset ${pos} in chunk at offset ${chunkIndex.chunkStartOffset} is truncated`,
        );
      }
      if (opcode === Opcode.MESSAGE) {
        // channel_id u16, sequence u32, log_time u64
        if (recordLength < 22n) {
          throw new Error(`Message record at offset ${pos} is too short`);
        }
        const logTime = view.getBigUint64(start + 6, true);
        sorted &&= logTimes.length === 0 || logTimes[logTimes.length - 1]! <= logTime;
        logTimes.push(logTime);
        offsets.push(pos);
        channelIds.push(view.getUint16(start, true));
      }
      pos = start + Number(recordLength);
    }
    if (pos !== view.byteLength) {
      throw new Error(
        `${view.byteLength - pos} bytes remaining in chunk at offset ${chunkIndex.chunkStartOffset}`,
      );
    }
    return ChunkMessageIndex.#sorted(
      BigUint64Array.from(logTimes),
      Float64Array.from(offsets),
      Uint16Array.from(channelIds),
      chunkIndex,
      sorted,
    );
  }

  /** Sorts entries by logTime then offset (unless `sorted` already) and checks the chunk's times */
  static #sorted(
    logTimes: BigUint64Array,
    offsets: Float64Array,
    channelIds: Uint16Array,
    chunkIndex: ChunkIndex,
    sorted: boolean,
  ): ChunkMessageIndex {
    const total = logTimes.length;
    const words = new Uint32Array(logTimes.buffer);
    if (!sorted) {
      const order = sortedOrder(words, offsets);
      const sortedLogTimes = new BigUint64Array(total);
      const sortedWords = new Uint32Array(sortedLogTimes.buffer);
      const sortedOffsets = new Float64Array(total);
      const sortedChannelIds = new Uint16Array(total);
      for (let j = 0; j < total; j++) {
        const from = order[j]!;
        sortedWords[2 * j] = words[2 * from]!;
        sortedWords[2 * j + 1] = words[2 * from + 1]!;
        sortedOffsets[j] = offsets[from]!;
        sortedChannelIds[j] = channelIds[from]!;
      }
      return ChunkMessageIndex.#sorted(
        sortedLogTimes,
        sortedOffsets,
        sortedChannelIds,
        chunkIndex,
        true,
      );
    }

    if (total > 0) {
      const first = logTimes[0]!;
      if (first < chunkIndex.messageStartTime) {
        throw new Error(
          `Chunk at offset ${chunkIndex.chunkStartOffset} contains a message with logTime (${first}) earlier than chunk messageStartTime (${chunkIndex.messageStartTime})`,
        );
      }
      const last = logTimes[total - 1]!;
      if (last > chunkIndex.messageEndTime) {
        throw new Error(
          `Chunk at offset ${chunkIndex.chunkStartOffset} contains a message with logTime (${last}) later than chunk messageEndTime (${chunkIndex.messageEndTime})`,
        );
      }
    }
    return new ChunkMessageIndex(logTimes, offsets, channelIds);
  }
}

/** The entries (u64 log time, u64 offset) of one MessageIndex record, at `start` in its section */
type MessageIndexList = { channelId: number; start: number; count: number };

/**
 * Finds the entries of each record in a chunk's message index section, without reading them.
 * Undefined if the section is damaged.
 */
export function messageIndexLists(
  view: DataView,
  chunkIndex: ChunkIndex,
): MessageIndexList[] | undefined {
  const lists: MessageIndexList[] = [];
  const missingChannels = new Set(chunkIndex.messageIndexOffsets.keys());
  let pos = 0;
  while (view.byteLength - pos >= 9) {
    const opcode = view.getUint8(pos);
    const recordLength = view.getBigUint64(pos + 1, true);
    const start = pos + 9;
    if (recordLength > BigInt(view.byteLength - start)) {
      return undefined;
    }
    pos = start + Number(recordLength);
    if (opcode !== Opcode.MESSAGE_INDEX) {
      continue;
    }
    if (recordLength < 6n) {
      return undefined;
    }
    const channelId = view.getUint16(start, true);
    const length = view.getUint32(start + 2, true);
    // A list that doesn't fill its record lost entries. (Or a later version of the spec appended a
    // field, but then scanning the chunk instead is only slower.)
    if (length % 16 !== 0 || length !== pos - start - 6) {
      return undefined;
    }
    missingChannels.delete(channelId);
    lists.push({ channelId, start: start + 6, count: length / 16 });
  }
  return pos === view.byteLength && missingChannels.size === 0 ? lists : undefined;
}

/** The positions of the entries, ordered by logTime, then by offset */
function sortedOrder(words: Uint32Array, offsets: Float64Array): Uint32Array {
  // Recorders mostly write a chunk's messages in time order, so ordering by offset is enough. That
  // sorts plain numbers (the offset above the position), 2 to 4 times faster than compareEntries.
  return orderByOffset(words, offsets) ?? orderByComparing(words, offsets);
}

/** Undefined if the messages aren't in time order in the chunk */
function orderByOffset(words: Uint32Array, offsets: Float64Array): Uint32Array | undefined {
  const total = offsets.length;
  const keys = new BigUint64Array(total);
  const keyWords = new Uint32Array(keys.buffer);
  for (let i = 0; i < total; i++) {
    const offset = offsets[i]!;
    if (offset > 0xffffffff) {
      return undefined;
    }
    keyWords[2 * i + LO] = i;
    keyWords[2 * i + HI] = offset;
  }
  keys.sort();
  const order = new Uint32Array(total);
  for (let i = 0; i < total; i++) {
    order[i] = keyWords[2 * i + LO]!;
    if (i > 0 && compareEntries(words, offsets, order[i - 1]!, order[i]!) > 0) {
      return undefined;
    }
  }
  return order;
}

function orderByComparing(words: Uint32Array, offsets: Float64Array): Uint32Array {
  const order = new Uint32Array(offsets.length);
  for (let i = 0; i < order.length; i++) {
    order[i] = i;
  }
  return order.sort((a, b) => compareEntries(words, offsets, a, b));
}

/** Orders entries `a` and `b` by logTime, then by offset */
function compareEntries(words: Uint32Array, offsets: Float64Array, a: number, b: number): number {
  const hi = words[2 * a + HI]! - words[2 * b + HI]!;
  if (hi !== 0) {
    return hi;
  }
  const lo = words[2 * a + LO]! - words[2 * b + LO]!;
  return lo !== 0 ? lo : offsets[a]! - offsets[b]!;
}

/** Parsed message indexes by message index section offset. See `ChunkDataCache`. */
export type ChunkMessageIndexCache = {
  getChunkMessageIndex?(messageIndexStartOffset: bigint): ChunkMessageIndex | undefined;
  setChunkMessageIndex?(
    messageIndexStartOffset: bigint,
    index: ChunkMessageIndex,
    chunkStartOffset: bigint,
  ): void;
};

type ChunkCursorParams = {
  chunkIndex: ChunkIndex;
  /** The chunk's place in the order the read reaches chunks */
  position: number;
  relevantChannels: Set<number> | undefined;
  startingAt: bigint | undefined;
  endingAt: bigint | undefined;
  reverse: boolean;
};

/**
 * ChunkCursor represents the reader's position in a particular chunk. The indexed reader holds
 * ChunkCursors in a heap in order to merge multiple chunks together.
 *
 * The cursor walks the chunk's ChunkMessageIndex within the time range, skipping messages on
 * channels that aren't relevant.
 */
export class ChunkCursor {
  public readonly chunkIndex: ChunkIndex;
  public readonly position: number;

  #relevantChannels?: Set<number>;
  #startingAt: bigint | undefined;
  #endingAt: bigint | undefined;
  #reverse: boolean;

  #index?: ChunkMessageIndex;
  // Next entry of #index to pop, moving by #step; done once it leaves [#first, #last]
  #next = 0;
  #first = 0;
  #last = -1;
  #step: 1 | -1;

  public constructor(params: ChunkCursorParams) {
    this.chunkIndex = params.chunkIndex;
    this.position = params.position;
    this.#relevantChannels = params.relevantChannels;
    this.#startingAt = params.startingAt;
    this.#endingAt = params.endingAt;
    this.#reverse = params.reverse;
    this.#step = params.reverse ? -1 : 1;
  }

  /**
   * Returns `< 0` if the callee's next available message logTime is earlier than `other`'s, `> 0`
   * for the opposite case. Never returns `0` because ties are broken by the chunks' offsets in the
   * file.
   *
   * Cursors that still need `loadMessageIndexes()` are sorted earlier so the caller can load them
   * and re-sort the cursors.
   */
  public compare(other: ChunkCursor): number {
    if (this.#reverse !== other.#reverse) {
      throw new Error("Cannot compare a reversed ChunkCursor to a non-reversed ChunkCursor");
    }

    let diff = Number(this.sortTime() - other.sortTime());

    // Break ties by chunk offset in the file
    if (diff === 0) {
      diff = Number(this.chunkIndex.chunkStartOffset - other.chunkIndex.chunkStartOffset);
    }

    return this.#reverse ? -diff : diff;
  }

  /**
   * Returns true if there are more messages available in the chunk. Message indexes must have been
   * loaded before using this method.
   */
  public hasMoreMessages(): boolean {
    if (this.#index == undefined) {
      throw new Error("loadMessageIndexes() must be called before hasMore()");
    }
    return this.#next >= this.#first && this.#next <= this.#last;
  }

  /**
   * Pop a message off of the chunk cursor and return its entry in `messageIndex`. Message indexes
   * must have been loaded before using this method.
   */
  public popMessage(): number {
    if (!this.hasMoreMessages()) {
      throw new Error(
        `Unexpected popMessage() call when no more messages are available, in chunk at offset ${this.chunkIndex.chunkStartOffset}`,
      );
    }
    const entry = this.#next;
    this.#next += this.#step;
    this.#skipIrrelevant();
    return entry;
  }

  /** The chunk's message index, once `loadMessageIndexes()` has been called */
  public messageIndex(): ChunkMessageIndex {
    if (this.#index == undefined) {
      throw new Error("loadMessageIndexes() must be called before messageIndex()");
    }
    return this.#index;
  }

  /**
   * Returns true if message indexes have been loaded, false if `loadMessageIndexes()` needs to be
   * called.
   */
  public hasMessageIndexes(): boolean {
    return this.#index != undefined;
  }

  /**
   * Loads the chunk's message index. A chunk without message indexes (allowed by the spec), or whose
   * messageIndexLength was set to 0 because they are wrong, is indexed by scanning its records,
   * which `loadChunk` loads.
   */
  public async loadMessageIndexes<TReadOptions>(
    readable: IReadable<TReadOptions>,
    loadChunk: (chunkIndex: ChunkIndex) => Promise<DataView>,
    readOptions?: TReadOptions,
    cache?: ChunkMessageIndexCache,
  ): Promise<void> {
    const { messageIndexOffsets, messageIndexLength, uncompressedSize } = this.chunkIndex;
    const mayBeRelevant =
      messageIndexOffsets.size === 0 ||
      !this.#relevantChannels ||
      [...messageIndexOffsets.keys()].some((id) => this.#relevantChannels!.has(id));
    if (
      (messageIndexOffsets.size === 0 || messageIndexLength === 0n) &&
      mayBeRelevant &&
      uncompressedSize > 0n
    ) {
      // Keyed by the chunk's start offset, which no message index section can have
      const key = this.chunkIndex.chunkStartOffset;
      let index = cache?.getChunkMessageIndex?.(key);
      if (!index) {
        index = ChunkMessageIndex.scan(await loadChunk(this.chunkIndex), this.chunkIndex);
        cache?.setChunkMessageIndex?.(key, index, key);
      }
      this.#setIndex(index);
      return;
    }

    let messageIndexStartOffset: bigint | undefined;
    let anyRelevant = false;
    let allRelevant = true;
    for (const [channelId, offset] of this.chunkIndex.messageIndexOffsets) {
      if (messageIndexStartOffset == undefined || offset < messageIndexStartOffset) {
        messageIndexStartOffset = offset;
      }
      if (!this.#relevantChannels || this.#relevantChannels.has(channelId)) {
        anyRelevant = true;
      } else {
        allRelevant = false;
      }
    }
    if (messageIndexStartOffset == undefined || !anyRelevant) {
      this.#index = new ChunkMessageIndex(
        new BigUint64Array(0),
        new Float64Array(0),
        new Uint16Array(0),
      );
      return;
    }

    // The index from a scan is keyed as above. It has the messages of every channel in the chunk,
    // also of any that messageIndexOffsets doesn't list.
    const scanKey = this.chunkIndex.chunkStartOffset;
    let scanned = cache?.getChunkMessageIndex?.(scanKey);
    let index = scanned ?? cache?.getChunkMessageIndex?.(messageIndexStartOffset);
    if (!index) {
      const bytes = await readable.read(
        messageIndexStartOffset,
        this.chunkIndex.messageIndexLength,
        readOptions,
      );
      index = ChunkMessageIndex.tryParse(bytes, this.chunkIndex);
      if (!index) {
        scanned = ChunkMessageIndex.scan(await loadChunk(this.chunkIndex), this.chunkIndex);
        index = scanned;
      }
      cache?.setChunkMessageIndex?.(scanned ? scanKey : messageIndexStartOffset, index, scanKey);
    }
    if (allRelevant && !scanned) {
      this.#relevantChannels = undefined;
    }
    this.#setIndex(index);
  }

  #setIndex(index: ChunkMessageIndex): void {
    this.#index = index;
    // Entries within [startingAt, endingAt]
    this.#first =
      this.#startingAt == undefined ? 0 : _.sortedIndex(index.logTimes, this.#startingAt);
    this.#last =
      (this.#endingAt == undefined
        ? index.logTimes.length
        : _.sortedLastIndex(index.logTimes, this.#endingAt)) - 1;
    // Reverse iteration walks the entries backwards, so messages with the same logTime come in
    // descending offset order
    this.#next = this.#reverse ? this.#last : this.#first;
    this.#skipIrrelevant();
  }

  #skipIrrelevant(): void {
    const relevant = this.#relevantChannels;
    if (!relevant || !this.#index) {
      return;
    }
    const channelIds = this.#index.channelIds;
    while (
      this.#next >= this.#first &&
      this.#next <= this.#last &&
      !relevant.has(channelIds[this.#next]!)
    ) {
      this.#next += this.#step;
    }
  }

  /**
   * The logTime the cursor is ordered by: its next message's, or before message indexes are loaded
   * (or once it is done) the chunk's first message time (last, for a reverse cursor).
   */
  public sortTime(): bigint {
    // If message indexes have been loaded and are non-empty, we return the logTime of the next available message.
    if (this.#index != undefined && this.#next >= this.#first && this.#next <= this.#last) {
      return this.#index.logTimes[this.#next]!;
    }

    // Fall back to the chunk index' start time or end time.
    return this.#reverse ? this.chunkIndex.messageEndTime : this.chunkIndex.messageStartTime;
  }
}
