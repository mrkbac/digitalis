// SPDX-License-Identifier: MPL-2.0

import { compare, fromNanoSec, toNanoSec } from "@foxglove/rostime";

import Log from "@digitalis/log";
import { ChunkCache, McapRecoveryScanner, type McapTypes } from "@digitalis/mcap-core";
import { DeserializingIterableSource } from "@digitalis/suite-base/players/IterablePlayer/DeserializingIterableSource";
import { McapIndexedIterableSource } from "@digitalis/suite-base/players/IterablePlayer/Mcap/McapIndexedIterableSource";
import type { MessageEvent, TopicSelection } from "@digitalis/suite-base/players/types";

import { WHOLE_MESSAGE_KEYS, seedKeys } from "./LiveHistoryBuffer";

const log = Log.getLogger(__filename);

/** Page size of the reads that walk back for transform frames. */
const WALK_PAGE_BYTES = 4 * 1024 * 1024;

/** A recording file read back with the regular MCAP sources, decoded with its own schemas. */
export type FileReader = {
  source: DeserializingIterableSource;
  /** Catches up with what was written since, for a read up to `endNs`; for the file being written. */
  refresh?: (endNs: bigint) => Promise<void>;
  terminate?: () => Promise<void>;
};

/** A file of the session, readable until the disk budget deletes it. */
export type RecordedFile = {
  name: string;
  /** Receive time of its first message. */
  startNs?: bigint;
  reader?: FileReader;
};

/**
 * Where a {@link LiveRecordingFiles.read} continues: in `file`, after `skip` of its messages
 * received at `ns`. The next file may start with messages received at `ns` too.
 */
export type ReadCursor = { file: string; ns: bigint; skip: number };

/**
 * A reader of an MCAP file that is still being written: it is scanned as it grows, the way a
 * followed recording is, and each refresh (after `beforeRead` with the read's end) catches up with
 * what was added.
 */
export async function openGrowing(
  readable: McapTypes.IReadable,
  decompressHandlers: McapTypes.DecompressHandlers,
  beforeRead: (endNs: bigint) => Promise<void>,
): Promise<FileReader> {
  const scanner = new McapRecoveryScanner(decompressHandlers);
  const live = await scanner.openLiveReader(readable, decompressHandlers, new ChunkCache());
  const source = new DeserializingIterableSource(new McapIndexedIterableSource(live.reader));
  return {
    source,
    refresh: async (endNs) => {
      await beforeRead(endNs);
      await scanner.scan(readable);
      live.grow();
      await source.initialize();
    },
  };
}

const selection = (topics: Iterable<string>): TopicSelection =>
  new Map(Array.from(topics, (topic) => [topic, { topic }]));

/**
 * The files one live session was recorded to, oldest first, read back as one recording: ranges,
 * and the state at a time (backfill). Each file is read by its own MCAP source, opened on first
 * use by `open`.
 */
export class LiveRecordingFiles {
  public files: RecordedFile[] = [];
  #open: (file: RecordedFile) => Promise<FileReader | undefined>;

  public constructor(open: (file: RecordedFile) => Promise<FileReader | undefined>) {
    this.#open = open;
  }

  /** Oldest receive time that can be read back. */
  public oldestNs(): bigint | undefined {
    return this.files.find((file) => file.startNs != undefined)?.startNs;
  }

  /** Stop reading back files the disk budget deleted; returns the oldest receive time left. */
  public async drop(names: readonly string[]): Promise<bigint | undefined> {
    for (const file of this.files.filter((candidate) => names.includes(candidate.name))) {
      await this.close(file);
    }
    this.files = this.files.filter((file) => !names.includes(file.name));
    return this.oldestNs();
  }

  /** Forget every file. */
  public async clear(): Promise<void> {
    for (const file of this.files) {
      await this.close(file);
    }
    this.files = [];
  }

  /** Closes the reader of `file`; the next read opens it again. */
  public async close(file: RecordedFile): Promise<void> {
    const reader = file.reader;
    file.reader = undefined;
    await reader?.terminate?.().catch(() => {});
  }

  /**
   * Messages received in [startNs, endNs] on `topics`, oldest first, in pages of about `maxBytes`
   * so the caller never holds more than that: pass the returned `next` to continue.
   */
  public async read(
    startNs: bigint,
    endNs: bigint,
    topics: readonly string[],
    maxBytes: number,
    from?: ReadCursor,
  ): Promise<{ messages: MessageEvent[]; next?: ReadCursor }> {
    const messages: MessageEvent[] = [];
    let bytes = 0;
    let ns = from?.ns ?? startNs;
    let files = this.files;
    if (from) {
      const resumed = files.findIndex((file) => file.name === from.file);
      // Evicted since the last page: what followed it starts at `ns` or later. Older files can
      // still be there (eviction passes over a file in use), and were read already.
      files =
        resumed >= 0
          ? files.slice(resumed)
          : files.filter((file) => file.startNs != undefined && file.startNs >= from.ns);
    }
    for (const file of files) {
      if (file.startNs == undefined || file.startNs > endNs) {
        continue;
      }
      const at = from?.file === file.name ? from : { file: file.name, ns, skip: 0 };
      const room = maxBytes - bytes;
      const read = await this.#withReader(
        file,
        endNs,
        async (source) => await readFile(source, at, endNs, topics, room),
      );
      if (!read) {
        continue;
      }
      messages.push(...read.messages);
      bytes += read.bytes;
      ns = read.cursor.ns;
      if (read.full) {
        return { messages, next: read.cursor };
      }
    }
    return { messages };
  }

  /**
   * The state at `atNs`: per topic its last message at or before then, from the newest file that
   * has one (found through the per-channel message indexes). For transform topics, the last
   * message per frame: the recording is walked back until every frame in `knownFrames` (by topic)
   * is found or the recording starts. Oldest first.
   */
  public async backfill(
    atNs: bigint,
    topics: readonly string[],
    knownFrames: Readonly<Record<string, readonly string[]>>,
  ): Promise<MessageEvent[]> {
    const time = fromNanoSec(atNs);
    const missing = new Set(topics);
    const result: MessageEvent[] = [];
    const upTo = this.files.filter((file) => file.startNs != undefined && file.startNs <= atNs);
    for (const file of upTo.reverse()) {
      if (missing.size === 0) {
        break;
      }
      const found =
        (await this.#withReader(
          file,
          atNs,
          async (source) => await source.getBackfillMessages({ topics: selection(missing), time }),
        )) ?? [];
      for (const msg of found) {
        missing.delete(msg.topic);
        result.push(msg);
      }
    }
    const older: MessageEvent[] = [];
    for (const msg of result) {
      const keys = seedKeys(msg);
      if (keys === WHOLE_MESSAGE_KEYS) {
        continue;
      }
      const wanted = new Set(knownFrames[msg.topic]);
      for (const key of keys) {
        wanted.delete(key);
      }
      older.push(...(await this.#walkBackFrames(msg.topic, toNanoSec(msg.receiveTime), wanted)));
    }
    // Older first also among equal times: a message found for one frame may carry an outdated
    // transform of another.
    return [...older, ...result].sort((a, b) => compare(a.receiveTime, b.receiveTime));
  }

  /**
   * Up to and including `untilNs`, the last message per frame of `wanted` on a transform topic,
   * reading back in windows that double, so a frame last sent long ago costs O(log) reads. Messages
   * received at the same time stay in the order received.
   * ponytail: a frame in `wanted` first sent after the seek time walks back to the recording start.
   */
  async #walkBackFrames(
    topic: string,
    untilNs: bigint,
    wanted: Set<string>,
  ): Promise<MessageEvent[]> {
    const oldest = this.oldestNs();
    const found = new Set<MessageEvent>();
    let end = untilNs;
    let span = 1_000_000_000n;
    while (wanted.size > 0 && oldest != undefined && end >= oldest) {
      const start = end - span < oldest ? oldest : end - span;
      const latest = new Map<string, MessageEvent>();
      let next: ReadCursor | undefined;
      do {
        const page = await this.read(start, end, [topic], WALK_PAGE_BYTES, next);
        for (const msg of page.messages) {
          for (const key of seedKeys(msg)) {
            if (wanted.has(key)) {
              latest.delete(key); // so the map stays in the order received
              latest.set(key, msg);
            }
          }
        }
        next = page.next;
      } while (next);
      for (const [key, msg] of latest) {
        wanted.delete(key);
        found.add(msg);
      }
      end = start - 1n;
      span *= 2n;
    }
    return [...found];
  }

  /**
   * Runs `run` on the reader of `file`. A file that fails (e.g. moved to the recording folder
   * meanwhile, so its old handle is gone) is opened again once; if it still fails it is skipped
   * for this read only: only eviction drops a file.
   */
  async #withReader<T>(
    file: RecordedFile,
    endNs: bigint,
    run: (source: DeserializingIterableSource) => Promise<T>,
  ): Promise<T | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        file.reader ??= await this.#open(file);
        if (!file.reader) {
          return undefined;
        }
        await file.reader.refresh?.(endNs);
        return await run(file.reader.source);
      } catch (error) {
        await this.close(file);
        if (attempt === 1) {
          log.warn(`Reading back ${file.name} failed`, error);
        }
      }
    }
    return undefined;
  }
}

/**
 * One file's part of a read: from `cursor` until `maxBytes` (then `full`) or `endNs`. Where it
 * stopped is in the returned cursor.
 */
async function readFile(
  source: DeserializingIterableSource,
  cursor: ReadCursor,
  endNs: bigint,
  topics: readonly string[],
  maxBytes: number,
): Promise<{ messages: MessageEvent[]; bytes: number; cursor: ReadCursor; full: boolean }> {
  const messages: MessageEvent[] = [];
  let bytes = 0;
  let toSkip = cursor.skip;
  let at = cursor;
  for await (const result of source.messageIterator({
    topics: selection(topics),
    start: fromNanoSec(cursor.ns),
    end: fromNanoSec(endNs),
    consumptionType: "full",
  })) {
    if (result.type !== "message-event") {
      continue;
    }
    const msg = result.msgEvent;
    const ns = toNanoSec(msg.receiveTime);
    if (toSkip > 0 && ns === cursor.ns) {
      toSkip--; // handed out on the previous page
      continue;
    }
    if (bytes >= maxBytes) {
      return { messages, bytes, cursor: at, full: true };
    }
    messages.push(msg);
    bytes += msg.sizeInBytes;
    at = { file: at.file, ns, skip: ns === at.ns ? at.skip + 1 : 1 };
  }
  return { messages, bytes, cursor: at, full: false };
}
