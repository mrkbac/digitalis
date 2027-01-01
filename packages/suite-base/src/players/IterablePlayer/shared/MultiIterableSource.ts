// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Time, compare, fromNanoSec, toSec } from "@foxglove/rostime";
import { Semaphore } from "async-mutex";

import Logger from "@digitalis/log";
import {
  accumulateMap,
  mergeMetadata,
  mergeTopicStats,
  setEndTime,
  setStartTime,
} from "@digitalis/suite-base/players/IterablePlayer/shared/utils/mergeInitialization";
import { mergeSequentialIterators } from "@digitalis/suite-base/players/IterablePlayer/shared/utils/mergeSequentialIterators";
import {
  filterSourcesForBackfill,
  filterSourcesByTimeRange,
} from "@digitalis/suite-base/players/IterablePlayer/shared/utils/sourceTimeOverlap";
import {
  validateAndAddNewTopics,
  validateAndAddNewDatatypes,
} from "@digitalis/suite-base/players/IterablePlayer/shared/utils/validateInitialization";
import { MessageEvent, PlayerAlert } from "@digitalis/suite-base/players/types";

import {
  IIterableSource,
  IteratorResult,
  Initialization,
  MessageIteratorArgs,
  GetBackfillMessagesArgs,
  ISerializedIterableSource,
} from "../IIterableSource";
import type { McapIterableSource } from "../Mcap/McapIterableSource";
import { ComparedSource, compareLabel } from "./ComparedSource";
import { FileTopicsSource, hasOnlyStaticTransforms, topicsWithMessages } from "./FileTopicsSource";
import { HydratedSourcePool } from "./HydratedSourcePool";
import { type CoverageSpan, type TopicCoverageArgs, joinSpans } from "./topicCoverage";

const log = Logger.getLogger(__filename);

export type MultiSource = (
  | {
      type: "files";
      // Local files; a string is a remote URL, so a comparison can mix both
      files: (Blob | string)[];
    }
  | {
      type: "urls";
      urls: string[];
      credentials?: RequestCredentials;
    }
) & {
  // Keep recordings apart instead of merging them: the side name of each file/URL, in order. Each
  // side's topics go under its own prefix (/a, /b, … in order of first appearance), files with the
  // same side name are merged, and every side is shifted to start at the same time.
  compare?: readonly string[];
  /** Initial offsets in seconds, in order of first appearance of each side. */
  compareOffsets?: readonly number[];
  /** Topics left out of each file/URL, in order, when they are merged */
  hiddenTopics?: readonly (readonly string[])[];
};

// Default total cache budget for remote sources, matching the single-file default.
const DEFAULT_CACHE_TOTAL_BYTES = 1024 * 1024 * 500; // 500 MiB

// Floor per-source cache so large fan-out sessions still fit at least one MCAP summary/index read.
const MIN_CACHE_PER_SOURCE_BYTES = 1024 * 1024 * 10; // 10 MiB

// Small bounded multi-file read-ahead that coalesces sequential remote reads without outrunning
// the per-source cache budget.
const DEFAULT_READ_AHEAD_BUFFER_BYTES = 1024 * 1024 * 2; // 2 MiB

// Sources initialized at once: concurrent MCAP schema parsing spikes worker memory (and, for
// remote sources, the request burst from concurrent summary reads). Heuristic; tune against real
// datasets.
const DEFAULT_INIT_CONCURRENCY = 4;
// Opening a remote file mostly waits on a round trip, so more of them overlap. Measured with 60
// files at 80 ms latency: 4 at once took 1.3 s, 8 took 0.7 s, 16 took 0.4 s. Kept at 8 because
// each open also parses its summary, and HTTP/1.1 browsers allow only 6 connections per host.
const DEFAULT_REMOTE_INIT_CONCURRENCY = 8;
// Raising the resident-reader budget made multi-file OOMs worse because evicted sources must fully
// rebuild their reader, cache, and parsed channels on re-hydration.
// Keep the smaller defaults until eviction can preserve the cheap per-source connection/cache
// while only dropping heavyweight reader state.
// Readers beyond either budget are closed (LRU) and re-opened on demand.
const DEFAULT_MAX_HYDRATED_SOURCES = 4;
const DEFAULT_MAX_HYDRATED_BYTES = 1024 * 1024 * 512; // 512 MiB

// Earliest-by-start sources to prewarm for t=0 playback. Small to avoid a large open/request burst.
const PREWARM_EARLIEST_COUNT = 3;

// Each update makes the player reload its preloaded blocks, so the sources' updates (each file
// publishes on its own clock) are merged into one per interval.
export const MIN_UPDATE_INTERVAL_MS = 2000;

/** Whether it has a place in time: a file without messages, e.g. cut off early, is at time zero */
function hasTimes({ start, end, topicStats }: Initialization): boolean {
  return (
    start.sec !== 0 ||
    start.nsec !== 0 ||
    end.sec !== 0 ||
    end.nsec !== 0 ||
    // Some clocks do start at zero
    [...topicStats.values()].some(({ numMessages }) => numMessages > 0)
  );
}

/** The ones that decide the time range */
function withTimes(initializations: Initialization[]): Initialization[] {
  const placed = initializations.filter(hasTimes);
  return placed.length > 0 ? placed : initializations;
}

// Times cannot go below zero. A side moved before zero shifts the whole comparison later.
function compareStartWithOffsets(initialStart: Time, offsets: readonly number[]): Time {
  const earliestOffset = offsets.reduce((min, offset) => Math.min(min, offset), 0);
  const lowest = fromNanoSec(BigInt(Math.round(-earliestOffset * 1e9)));
  return compare(initialStart, lowest) < 0 ? lowest : initialStart;
}

/** What to call a file/URL in an alert */
function entryName(entry: Blob | string | undefined): string {
  if (typeof entry === "string") {
    const name =
      entry
        .replace(/[?#].*$/, "")
        .split("/")
        .at(-1) ?? "";
    try {
      return decodeURIComponent(name);
    } catch {
      return name;
    }
  }
  return entry instanceof File ? entry.name : "";
}

export class MultiIterableSource implements ISerializedIterableSource {
  public readonly sourceType = "serialized";
  private SourceConstructor: typeof McapIterableSource;
  private dataSource: MultiSource;
  private sourceImpl: IIterableSource<Uint8Array>[] = [];
  #pool: HydratedSourcePool | undefined;
  // Each source's newest Initialization, in the order of `#sources`
  #inits: Initialization[] = [];
  #sources: IIterableSource<Uint8Array>[] = [];
  #changed = false;
  // What the pending updates changed (see Initialization.updatedRanges); undefined: anything
  #updatedRanges: Initialization["updatedRanges"] = [];
  // Sources that may still publish updates (e.g. whose index is still being rebuilt)
  #updating = 0;
  #wake: (() => void) | undefined;
  #lastUpdate = 0;
  // Skip the update throttle once, e.g. for a change the user is waiting on
  #urgent = false;
  // When comparing: one source per side, and the time all sides are aligned to start at
  #compared: ComparedSource[] | undefined;
  // When merging: the files in order, around the readers that `#inits` came from
  #files: FileTopicsSource[] | undefined;
  // When merging: an alert for each file that can't be opened and is left out
  #skippedAlerts: PlayerAlert[] = [];
  #compareStart: Time | undefined;
  // The last setCompareOffsets request applied, published with the sides
  #compareRequest: number | undefined;
  // Sources built by the caller (e.g. the files of one compared side), instead of from `dataSource`
  readonly #prebuilt: IIterableSource<Uint8Array>[] | undefined;

  public constructor(
    dataSource: MultiSource,
    SourceConstructor: typeof McapIterableSource,
    prebuilt?: IIterableSource<Uint8Array>[],
  ) {
    this.dataSource = dataSource;
    this.SourceConstructor = SourceConstructor;
    this.#prebuilt = prebuilt;
  }

  private async loadMultipleSources(): Promise<Initialization[]> {
    const { type } = this.dataSource;
    const concurrency =
      type === "urls" ? DEFAULT_REMOTE_INIT_CONCURRENCY : DEFAULT_INIT_CONCURRENCY;
    if (this.#prebuilt) {
      return await this.#openMerged(this.#prebuilt, concurrency);
    }

    // One bounded reader pool shared by files and URLs
    this.#pool = new HydratedSourcePool({
      maxBytes: DEFAULT_MAX_HYDRATED_BYTES,
      maxCount: DEFAULT_MAX_HYDRATED_SOURCES,
    });

    // Local files and remote URLs; a comparison of files may add URLs to them
    const entries: (Blob | string)[] =
      this.dataSource.type === "files" ? this.dataSource.files : this.dataSource.urls;
    const credentials = this.dataSource.type === "urls" ? this.dataSource.credentials : undefined;
    const numSources = entries.filter((entry) => typeof entry === "string").length;

    // Split remote cache budget across sources, but keep a floor so large fan-out sessions do
    // not drop below a single MCAP metadata read and crash CachedFilelike.
    const perSourceCache = Math.max(
      MIN_CACHE_PER_SOURCE_BYTES,
      Math.floor(DEFAULT_CACHE_TOTAL_BYTES / Math.max(1, numSources)),
    );

    if (perSourceCache * numSources > DEFAULT_CACHE_TOTAL_BYTES) {
      log.warn(
        `Cache budget (${DEFAULT_CACHE_TOTAL_BYTES} bytes) is less than minimum per-source cache ` +
          `(${MIN_CACHE_PER_SOURCE_BYTES} bytes) × ${numSources} sources. ` +
          `Each source will use ${perSourceCache} bytes; total may exceed budget.`,
      );
    }

    // Read-ahead stays on (the default) so sequential remote reads coalesce into fewer requests.
    // With several sources it gets a small buffer (well under the per-source cache floor); a
    // single source keeps getNewConnection's own default.
    const readAheadBufferBytes = numSources > 1 ? DEFAULT_READ_AHEAD_BUFFER_BYTES : undefined;

    const sources: IIterableSource<Uint8Array>[] = entries.map((entry) =>
      typeof entry === "string"
        ? new this.SourceConstructor({
            type: "url",
            url: entry,
            credentials,
            cacheSizeInBytes: perSourceCache,
            readAheadBufferBytes,
            // Opening a bundle reads every file's header; read-ahead from it would download each
            // file whether it plays or not. initializeSources prefetches the earliest one instead
            readAheadFromInitialData: numSources <= 1,
            pool: this.#pool,
          })
        : new this.SourceConstructor({ type: "file", file: entry, pool: this.#pool }),
    );

    // Bound local and remote initialization (`concurrency`): concurrent MCAP summary parsing can
    // spike worker memory in large multi-file sessions.
    const sideNames = this.dataSource.compare;
    if (sideNames == undefined || sideNames.length !== sources.length) {
      return await this.#openMerged(sources, concurrency);
    }

    // One compared source per side name, in order of first appearance; a side of several files
    // merges them first
    const names = [...new Set(sideNames)];
    const compared = names.map((name, side) => {
      const isMember = (_: unknown, index: number) => sideNames[index] === name;
      const members = sources.filter(isMember);
      const merged =
        members.length === 1
          ? members[0]!
          : new MultiIterableSource(
              this.dataSource.type === "files"
                ? { type: "files", files: this.dataSource.files.filter(isMember) }
                : { type: "urls", urls: this.dataSource.urls.filter(isMember) },
              this.SourceConstructor,
              members,
            );
      return new ComparedSource(merged, `/${compareLabel(side)}`, name);
    });
    this.#compared = compared;
    this.sourceImpl.push(...compared);
    const initializations = await Promise.all(this.initializeSources(compared, concurrency));
    const earliest = withTimes(initializations)
      .map((init) => init.start)
      .sort(compare)[0]!;
    this.#compareStart = earliest;
    const offsets = this.dataSource.compareOffsets ?? [];
    const start = compareStartWithOffsets(earliest, offsets);
    return compared.map((source, side) => source.alignStartTo(start, offsets[side]));
  }

  /** Move each compared side by `offsetsSec[i]` seconds; reported through waitForUpdate() */
  public async setCompareOffsets(offsetsSec: readonly number[], request: number): Promise<void> {
    if (!this.#compared || !this.#compareStart) {
      return;
    }
    this.#compareRequest = request;
    const start = compareStartWithOffsets(this.#compareStart, offsetsSec);
    this.#compared.forEach((source, side) => {
      const init = source.alignStartTo(start, offsetsSec[side] ?? 0);
      const index = this.#sources.indexOf(source);
      if (index >= 0) {
        this.#inits[index] = init;
      }
    });
    // Every message moved
    this.#updatedRanges = undefined;
    this.#changed = true;
    this.#urgent = true;
    this.#wake?.();
  }

  /**
   * Opens the files to merge. One that can't be opened, such as the last file of a recorder that
   * lost power, is left out with an alert; it only fails when none can be opened.
   */
  async #openMerged(
    sources: IIterableSource<Uint8Array>[],
    concurrency: number,
  ): Promise<Initialization[]> {
    // Before they open, so that terminate() reaches all of them
    this.sourceImpl.push(...sources);
    const results = await Promise.allSettled(this.initializeSources(sources, concurrency));
    const initializations = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    const failures = results.flatMap((result, index) =>
      result.status === "rejected" ? [{ index, reason: result.reason as unknown }] : [],
    );
    if (failures.length === 0) {
      return initializations;
    }
    if (initializations.length === 0) {
      throw failures[0]!.reason;
    }
    const entries: (Blob | string)[] =
      this.dataSource.type === "files" ? this.dataSource.files : this.dataSource.urls;
    this.#skippedAlerts = failures.map(({ index, reason }) => ({
      severity: "error",
      message: `File ${entryName(entries[index]) || index + 1} can't be opened and is left out`,
      error: reason instanceof Error ? reason : new Error(String(reason)),
      tip: "The other files are open. Check that this file is complete and can be reached.",
    }));
    const isOpen = (_: unknown, index: number) => results[index]!.status === "fulfilled";
    this.sourceImpl = sources.filter(isOpen);
    this.dataSource = {
      ...this.dataSource,
      hiddenTopics: sources
        .map((_, index) => this.dataSource.hiddenTopics?.[index] ?? [])
        .filter(isOpen),
    };
    await Promise.allSettled(
      failures.map(async ({ index }) => {
        await sources[index]!.terminate?.();
      }),
    );
    return initializations;
  }

  // In the order of `sources`
  private initializeSources(
    sources: IIterableSource<Uint8Array>[],
    concurrency: number,
  ): Promise<Initialization>[] {
    const semaphore = new Semaphore(concurrency);
    // The first messages to play come from the earliest source; fetch them while the rest open.
    // Sources usually open in time order, so this prefetches few besides the earliest
    let earliest: Time | undefined;
    return sources.map(
      async (source) =>
        await semaphore.runExclusive(async () => {
          const init = await source.initialize();
          if (!earliest || compare(init.start, earliest) < 0) {
            earliest = init.start;
            source.prefetchStart?.();
          }
          return init;
        }),
    );
  }

  public async initialize(): Promise<Initialization> {
    const initializations: Initialization[] = await this.loadMultipleSources();

    if (!this.#compared) {
      this.#files = this.sourceImpl.map(
        (source, index) => new FileTopicsSource(source, this.dataSource.hiddenTopics?.[index]),
      );
      this.sourceImpl = [...this.#files];
    }
    this.#inits = initializations;
    this.#sources = [...this.sourceImpl];
    this.#pinStaticTransforms();

    const resultInit: Initialization = this.#mergeInits();
    if (this.#compared) {
      // Offsets can change at any time, so a comparison never stops updating
      this.#updating += 1;
    }
    this.#sources.forEach((source, index) => {
      if (source.waitForUpdate) {
        this.#updating += 1;
        void this.#followUpdates(source, index);
      }
    });

    this.#sortSources();

    // Warm earliest sources so t=0 playback does not stall re-hydrating them.
    await this.#prewarmEarliestSources();

    return resultInit;
  }

  /**
   * A file with nothing but static transforms applies from the start of the other files. It keeps
   * its times when they are within the other files' and another file has the same topic: whoever
   * made it may have placed its messages to come after the ones they replace. Returns whether any
   * file moved.
   */
  #pinStaticTransforms(): boolean {
    if (!this.#files) {
      return false;
    }
    const isStatic = this.#inits.map(hasOnlyStaticTransforms);
    // A file without messages has no times to go by
    const others = this.#inits.filter(
      (init, index) => !isStatic[index]! && topicsWithMessages(init).length > 0 && hasTimes(init),
    );
    const start = others.map((init) => init.start).sort(compare)[0];
    const end = others
      .map((init) => init.end)
      .sort(compare)
      .at(-1);
    const topics = this.#files.map(
      (file, index) => new Set(file.mapInit(this.#inits[index]!).topics.map(({ name }) => name)),
    );
    const keepsTimes = (index: number) => {
      const init = this.#inits[index]!;
      return (
        !isStatic[index]! ||
        (start != undefined &&
          end != undefined &&
          compare(init.start, start) >= 0 &&
          compare(init.end, end) <= 0 &&
          topics.some(
            (names, other) =>
              other !== index && [...names].some((name) => topics[index]!.has(name)),
          ))
      );
    };
    let moved = false;
    this.#files.forEach((file, index) => {
      moved = file.pinTo(keepsTimes(index) ? undefined : start) || moved;
    });
    return moved;
  }

  #mergeInits(): Initialization {
    return this.mergeInitializations(
      this.#files?.map((file, index) => file.mapInit(this.#inits[index]!)) ?? this.#inits,
    );
  }

  #sortSources(): void {
    this.sourceImpl.sort((a, b) => {
      const aStart = a.getStart?.() ?? { sec: 0, nsec: 0 };
      const bStart = b.getStart?.() ?? { sec: 0, nsec: 0 };
      return compare(aStart, bStart);
    });
  }

  async #followUpdates(source: IIterableSource<Uint8Array>, index: number): Promise<void> {
    try {
      for (;;) {
        const init = await source.waitForUpdate?.();
        if (!init) {
          return;
        }
        this.#inits[index] = init;
        this.#changed = true;
        // The ranges are those of the file's own times, which a moved file isn't read at
        this.#updatedRanges =
          this.#files?.[index]?.isPinned() === true
            ? undefined
            : this.#updatedRanges &&
              init.updatedRanges && [...this.#updatedRanges, ...init.updatedRanges];
        this.#wake?.();
      }
    } catch (error) {
      log.error("Source update failed", error);
    } finally {
      this.#updating -= 1;
      this.#wake?.();
    }
  }

  /**
   * Resolves with the merged Initialization whenever one of the sources has grown (at most once per
   * MIN_UPDATE_INTERVAL_MS), and with undefined once none of them can grow any more.
   */
  public async waitForUpdate(): Promise<Initialization | undefined> {
    while (!this.#changed && this.#updating > 0) {
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
    if (!this.#changed) {
      return undefined;
    }
    // The last update (no source can grow any more) goes out right away
    const until = this.#lastUpdate + MIN_UPDATE_INTERVAL_MS;
    while (this.#updating > 0 && Date.now() < until && !this.#urgent) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, until - Date.now());
        this.#wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    this.#lastUpdate = Date.now();
    this.#changed = false;
    this.#urgent = false;
    if (this.#pinStaticTransforms()) {
      this.#updatedRanges = undefined;
    }
    this.#sortSources();
    const merged = this.#mergeInits();
    merged.updatedRanges = this.#updatedRanges;
    this.#updatedRanges = [];
    return merged;
  }

  // Touch earliest sources in descending start order so the earliest become most-recently-used.
  // Prewarm failures are non-fatal; the source will hydrate on demand later.
  async #prewarmEarliestSources(): Promise<void> {
    if (!this.#pool) {
      return;
    }
    const warmCount = Math.min(PREWARM_EARLIEST_COUNT, this.sourceImpl.length);
    for (let index = warmCount - 1; index >= 0; index--) {
      try {
        await this.sourceImpl[index]?.prewarm?.();
      } catch (err) {
        log.debug("prewarmEarliestSources: source prewarm failed", err);
      }
    }
  }

  public async *messageIterator(
    opt: MessageIteratorArgs,
  ): AsyncIterableIterator<Readonly<IteratorResult<Uint8Array>>> {
    // Restrict iteration to sources overlapping the requested time range to avoid irrelevant
    // remote reads during block loading.
    const relevantSources = filterSourcesByTimeRange(this.sourceImpl, opt.start, opt.end);

    // Start later iterators only when playback reaches their start time, avoiding concurrent
    // byte-range requests to all remote MCAP files.
    yield* mergeSequentialIterators(relevantSources, opt);
  }
  public async getBackfillMessages(
    args: GetBackfillMessagesArgs,
  ): Promise<MessageEvent<Uint8Array>[]> {
    // Only consider sources that could contain messages at or before the backfill time.
    const relevantSources = filterSourcesForBackfill(this.sourceImpl, args.time);

    // Iterate newest-first so we start near the seek target. Sources may overlap, so a topic found
    // in a later source is still asked of earlier ones that end after that message, and the newest
    // message wins; for back-to-back sources this stops as soon as every topic has a value.
    const newest = new Map<string, MessageEvent<Uint8Array>>();

    for (let index = relevantSources.length - 1; index >= 0; index--) {
      const source = relevantSources[index]!;
      const sourceEnd = source.getEnd?.();
      const topicsForSource = new Map(
        [...args.topics].filter(([topic]) => {
          const found = newest.get(topic);
          return !found || !sourceEnd || compare(sourceEnd, found.receiveTime) > 0;
        }),
      );
      if (topicsForSource.size === 0) {
        continue;
      }
      const messages = await source.getBackfillMessages({ ...args, topics: topicsForSource });
      for (const message of messages) {
        const found = newest.get(message.topic);
        if (!found || compare(message.receiveTime, found.receiveTime) > 0) {
          newest.set(message.topic, message);
        }
      }
    }

    return [...newest.values()];
  }

  /** One file after the other, and only where needed: each may have to open its index again */
  public async getTopicCoverage(args: TopicCoverageArgs): Promise<CoverageSpan[] | undefined> {
    const spans: CoverageSpan[] = [];
    let hasTopic = false;
    for (const [i, source] of this.#sources.entries()) {
      const init = this.#files?.[i]?.mapInit(this.#inits[i]!) ?? this.#inits[i]!;
      const count = init.topicStats.get(args.topic)?.numMessages;
      if (args.abort?.aborted === true) {
        return undefined;
      }
      if (!init.topics.some(({ name }) => name === args.topic)) {
        continue;
      }
      hasTopic = true;
      if (count === 0) {
        continue;
      }
      const [start, end] = [toSec(init.start), toSec(init.end)];
      if (count != undefined && end - start <= args.resolution) {
        spans.push({ start, end, count });
        continue;
      }
      const ofSource = await source.getTopicCoverage?.(args);
      if (!ofSource) {
        return undefined;
      }
      spans.push(...ofSource);
    }
    return hasTopic ? joinSpans(spans, args.resolution) : undefined;
  }

  public async terminate(): Promise<void> {
    try {
      // Attempt every source terminate; one rejection must not skip the others or the pool teardown.
      const results = await Promise.allSettled(
        this.sourceImpl.map(async (source) => await source.terminate?.()),
      );
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (rejected.length > 0) {
        for (const failure of rejected) {
          log.error("MultiIterableSource source terminate failed", failure.reason);
        }
        throw rejected[0]!.reason;
      }
    } finally {
      // Always tear down the pool, even if a source failed to terminate.
      await this.#pool?.terminate();
    }
  }

  private mergeInitializations(initializations: Initialization[]): Initialization {
    const resultInit: Initialization = {
      start: { sec: Number.MAX_SAFE_INTEGER, nsec: Number.MAX_SAFE_INTEGER },
      end: { sec: Number.MIN_SAFE_INTEGER, nsec: Number.MIN_SAFE_INTEGER },
      datatypes: new Map(),
      metadata: [],
      alerts: [...this.#skippedAlerts],
      profile: "",
      publishersByTopic: new Map(),
      topics: [],
      topicStats: new Map(),
      indexedBackfill: initializations.every((init) => init.indexedBackfill === true),
    };

    for (const { start, end } of withTimes(initializations)) {
      resultInit.start = setStartTime(resultInit.start, start);
      resultInit.end = setEndTime(resultInit.end, end);
    }

    for (const init of initializations) {
      if (init.recordingFiles) {
        resultInit.recordingFiles = [...(resultInit.recordingFiles ?? []), ...init.recordingFiles];
      }
      resultInit.profile = init.profile ?? resultInit.profile;
      resultInit.publishersByTopic = accumulateMap(
        resultInit.publishersByTopic,
        init.publishersByTopic,
      );
      resultInit.topicStats = mergeTopicStats(resultInit.topicStats, init.topicStats);
      resultInit.metadata = mergeMetadata(resultInit.metadata, init.metadata);
      resultInit.alerts.push(...init.alerts);
      validateAndAddNewDatatypes(resultInit, init);
      validateAndAddNewTopics(resultInit, init);
    }
    if (this.#compared) {
      resultInit.compareSides = this.#compared.map((source) => source.side());
      resultInit.compareRequest = this.#compareRequest;
    }
    // A partial container summary would understate storage and channel totals.
    if (initializations.some((init) => init.recordingFiles == undefined)) {
      resultInit.recordingFiles = undefined;
    }
    return resultInit;
  }
}
