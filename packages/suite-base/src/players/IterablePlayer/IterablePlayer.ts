// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  Time,
  add,
  clampTime,
  compare,
  fromMillis,
  fromNanoSec,
  subtract,
  toMillis,
  toNanoSec,
  toRFC3339String,
  toString,
} from "@foxglove/rostime";
import * as _ from "lodash-es";

import { debouncePromise } from "@digitalis/den/async";
import { filterMap } from "@digitalis/den/collection";
import Log from "@digitalis/log";
import { Immutable, Metadata, ParameterValue } from "@digitalis/suite";
import {
  DeserializingIterableSource,
  pickFields,
} from "@digitalis/suite-base/players/IterablePlayer/DeserializingIterableSource";
import { freezeMetadata } from "@digitalis/suite-base/players/IterablePlayer/freezeMetadata";
import PlayerAlertManager from "@digitalis/suite-base/players/PlayerAlertManager";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { applySamplingGuardToSubscriptions } from "@digitalis/suite-base/players/samplingGuard";
import {
  sameTopicSelection,
  subscriptionCovers,
} from "@digitalis/suite-base/players/subscriptionEquality";
import {
  BatchIteratorOptions,
  Player,
  PlayerPresence,
  PlayerState,
  PlayerStateActiveData,
  Progress,
  PublishPayload,
  RecordingFileInfo,
  CompareSide,
  MessageEvent,
  SetSubscriptionsOptions,
  SubscribePayload,
  Topic,
  TopicSelection,
  TopicStats,
  InspectionIteratorOptions,
} from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { preloadCloudini } from "@digitalis/suite-base/util/cloudini";
import delay from "@digitalis/suite-base/util/delay";
import { preloadDraco } from "@digitalis/suite-base/util/draco";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";

import { BlockLoader } from "./BlockLoader";
import { BufferedIterableSource } from "./BufferedIterableSource";
import {
  GetBackfillMessagesArgs,
  IDeserializedIterableSource,
  IIterableSource,
  ISerializedIterableSource,
  Initialization,
  IteratorResult,
  MessageIteratorArgs,
} from "./IIterableSource";
import { SharedRangeReads } from "./SharedRangeReads";
import type { CoverageSpan, TopicCoverageArgs } from "./shared/topicCoverage";

const log = Log.getLogger(__filename);
// Number of bytes that we aim to keep in the cache.
// Setting this to higher than 1.5GB caused the renderer process to crash on linux.
// See: https://github.com/foxglove/studio/pull/1733
const DEFAULT_CACHE_SIZE_BYTES = 1.0e9;

const MEGABYTE = 1024 * 1024;
// Playback read-ahead cache for raw (serialized) messages
const PLAYBACK_CACHE_BYTES = 300 * MEGABYTE;
// Playback read-ahead cache for sources that hand out deserialized messages
const DESERIALIZED_PLAYBACK_CACHE_BYTES = 600 * MEGABYTE;

// From this speed on, playback skims: sources read only what is shown, SKIM_UPDATES_PER_SEC
// times per second, instead of every message.
const SKIM_MIN_SPEED = 10;
const SKIM_UPDATES_PER_SEC = 30;
// How often skim checks whether playback keeps up with the requested speed
const SKIM_ADAPT_WINDOW_SEC = 3;
// Below this fraction of the requested speed, skim takes fewer, larger steps
const SKIM_MIN_ACHIEVED_SPEED = 0.8;
// From this fraction on, skim tries more updates again, a few more per window. A step up stays
// within 0.95 / 0.8, so on its own it doesn't fall below SKIM_MIN_ACHIEVED_SPEED and step back down.
const SKIM_RECOVERED_SPEED = 0.95;
const SKIM_STEP_UP = 1.15;
// A step up resets the playback iterator, which drops what skim read ahead, so it waits until this
// many checks in a row kept up (or a reset for another reason, e.g. a seek). A step down applies at once.
const SKIM_STEP_UP_CHECKS = 3;

// Amount to wait until panels have had the chance to subscribe to topics before
// we start playback
const START_DELAY_MS = 100;
// A playUntil of at most this much is a step: it goes there in one tick, whatever the speed
const STEP_TICK_MS = 1000;
// Messages kept to send again at the playhead (see #loadedMessages)
const LOADED_MESSAGES_BYTES = 64 * MEGABYTE;
// Shortest pause between playback ticks (see #statePlay)
const MIN_TICK_MS = 4;

// Messages are laid out in blocks with a fixed number of milliseconds.
const MIN_MEM_CACHE_BLOCK_SIZE_NS = 0.1e9;

// Original comment from webviz:
// Preloading algorithms slow when there are too many blocks.
// Adaptive block sizing is simpler than using a tree structure for immutable updates but
// less flexible, so we may want to move away from a single-level block structure in the future.
const MAX_BLOCKS = 100;

/**
 * How long a loading seek may hold up a newer one. Within it the loading seek finishes and shows,
 * so views keep updating during a drag; past it the seek is stopped, so a stalled read can't block.
 */
export const SEEK_SHOW_LIMIT_MS = 1000;

// Amount to seek into the data source from the start when loading the player. The purpose of this
// is to provide some initial data to subscribers.
const SEEK_ON_START_NS = BigInt(99 * 1e6);

const MEMORY_INFO_BUFFERED_MSGS = "Buffered messages";

const EMPTY_ARRAY = Object.freeze([]);
/**
 * Hook invoked on a seek to optionally expand the backfill messages before they are emitted, e.g.
 * to replay a video GOP so a P/B-frame is decodable. It receives the raw backfill messages, an
 * unbuffered source to read further messages from, and a getter for the current abort signal,
 * and returns the (possibly expanded) message set. Kept generic so the player carries no
 * codec-specific knowledge; the data-source layer decides whether to supply one.
 *
 * Not exported: it is referenced only by `IterablePlayerOptions` below; consumers supply a
 * structurally-compatible function (e.g. `expandVideoSeekBackfill`) without naming the type.
 */
type ExpandBackfill = (
  messages: MessageEvent[],
  source: Pick<IDeserializedIterableSource, "messageIterator">,
  getAbortSignal: () => AbortSignal | undefined,
) => Promise<MessageEvent[]>;

type IterablePlayerOptions = {
  source: IDeserializedIterableSource | ISerializedIterableSource;

  // Optional player name
  name?: string;

  // Optional set of key/values to store with url handling
  urlParams?: Record<string, string | string[]>;

  // Source identifier used in constructing state urls.
  sourceId: string;

  // Set to _false_ to disable preloading. (default: true)
  enablePreload?: boolean;

  // Max. time that messages will be buffered ahead for smoother playback. (default: 10sec)
  readAheadDuration?: Time;

  // Optional hook to expand the seek backfill (e.g. replay a video GOP). No-op when omitted,
  // keeping the player free of codec-specific knowledge.
  expandBackfill?: ExpandBackfill;
};

type IterablePlayerState =
  | "preinit"
  | "initialize"
  | "start-play"
  | "idle"
  | "seek-backfill"
  | "play"
  | "close"
  | "reset-playback-iterator";

/** Whether messages loaded with `loaded` include those that `wanted` pairs with other topics */
function hasPairsOf(loaded: SubscribePayload | undefined, wanted: SubscribePayload): boolean {
  return wanted.pairsWith?.every((reader) => loaded?.pairsWith?.includes(reader) === true) ?? true;
}

/**
 * IterablePlayer implements the Player interface for IIterableSource instances.
 *
 * The iterable player reads messages from an IIterableSource. The player is implemented as a state
 * machine. Each state runs until it finishes. A request to change state is handled by each state
 * detecting that there is another state waiting and cooperatively ending itself.
 */
export class IterablePlayer implements Player {
  #urlParams?: Record<string, string | string[]>;
  #name?: string;
  #nextState?: IterablePlayerState;
  // The source grew while a state other than idle/play held the playback iterator
  #playbackIteratorStale = false;
  // Playback stopped because it ran into the end (not a pause, seek or playUntil limit): a source
  // that grows continues it, like a live connection
  #playedToEnd = false;
  #state: IterablePlayerState = "preinit";
  #runningState: boolean = false;

  #isPlaying: boolean = false;
  #listener?: (playerState: PlayerState) => Promise<void>;
  #speed: number = 1.0;
  #start?: Time;
  #end?: Time;
  #enablePreload = true;
  readonly #expandBackfill?: ExpandBackfill;

  // next read start time indicates where to start reading for the next tick
  // after a tick read, it is set to 1nsec past the end of the read operation (preparing for the next tick)
  #lastTickMillis?: number;
  // This is the "lastSeekTime" emitted in the playerState. This indicates the emit is due to a seek.
  #lastSeekEmitTime: number = Date.now();

  #providerTopics: Topic[] = [];
  #providerTopicStats = new Map<string, TopicStats>();
  #providerDatatypes: RosDatatypes = new Map();

  #capabilities: string[] = [PLAYER_CAPABILITIES.setSpeed, PLAYER_CAPABILITIES.playbackControl];
  #profile: string | undefined;
  #recordingFiles: readonly RecordingFileInfo[] | undefined;
  #compareSides: readonly CompareSide[] | undefined;
  #compareRequest: number | undefined;
  #subscriptions: SubscribePayload[] = [];
  #allTopics: TopicSelection = new Map();
  /** The generation of the newest setSubscriptions call that asked for each topic selection. */
  #generationOf = new WeakMap<TopicSelection, number | undefined>();
  /** The topic selections the playback iterator and `#messages` were loaded for. */
  #playbackTopics: TopicSelection = this.#allTopics;
  #messagesTopics: TopicSelection = this.#allTopics;
  #preloadTopics: TopicSelection = new Map();

  #progress: Progress = {};
  // Set by the idle loadedRangesChange handler; progress is refreshed once per emit, not per change
  #loadedRangesChanged = false;
  #id: string = randomUUID();
  #messages: Immutable<MessageEvent[]> = [];
  #receivedBytes: number = 0;
  #hasError = false;
  #lastRangeMillis?: number;
  #lastMessageEvent?: MessageEvent;
  #lastStamp?: Time;
  #publishedTopics = new Map<string, Set<string>>();
  #seekTarget?: Time;
  /** When the running seek started to load its messages (performance.now()); unset once loaded */
  #seekLoadStart?: number;
  /**
   * Topics whose last messages at the playhead were emitted, with the subscription they were loaded
   * for. Subscribing with `load: "missing"` loads only the others, which is no seek for panels: they
   * keep what they show. Undefined: the current moment has to load as a whole. Changed in place while
   * it is valid, so that a running load notices a reset.
   */
  #shownTopics?: Map<string, SubscribePayload>;
  /**
   * What was loaded for the current moment while paused, by topic, to send it again without reading:
   * a quick look goes back and forth between topics, and needs a video's frames since the keyframe.
   */
  #loadedMessages = new Map<string, { subscription: SubscribePayload; messages: MessageEvent[] }>();
  #loadedMessagesTime?: Time;
  /** Counts the source's updates, so that a load notices one while it runs */
  #sourceUpdateCount = 0;
  /**
   * Set from when playback starts to skim, which leaves out messages, until all topics are loaded
   * again: when that was, and the last message shown per topic since
   */
  #skimShown?: { since: Time; latest: Map<string, Time> };
  /** Stops the loading seek once a newer one has waited for SEEK_SHOW_LIMIT_MS */
  #seekLoadLimit?: ReturnType<typeof setTimeout>;
  /** Whether #messages holds a seek's messages that the listener has not been given yet */
  #hasSeekMessagesToEmit = false;
  /** Whether the last seek to emit was one a newer seek let finish */
  #isAfterShownSeek = false;
  #presence = PlayerPresence.INITIALIZING;

  // To keep reference equality for downstream user memoization cache the currentTime provided in the last activeData update
  // See additional comments below where _currentTime is set
  #currentTime?: Time;

  #alertManager = new PlayerAlertManager();

  #iterableSource: IDeserializedIterableSource | ISerializedIterableSource;
  #bufferedSource: IIterableSource;
  // Buffering source implementation. We store a reference to it here so we can access buffer information such as loaded ranges & memory size.
  #bufferImpl: BufferedIterableSource;
  readonly #deserializingSource?: DeserializingIterableSource;

  // Some states register an abort controller to signal they should abort
  #abort?: AbortController;
  /** Aborted by close(): ends waits that #abort must not end, such as the decoder preload */
  #closeAbort = new AbortController();

  // The iterator for reading messages during playback
  #playbackIterator?: AsyncIterator<Readonly<IteratorResult>>;
  // A playback read a state change interrupted (e.g. pausing while a remote file loads). Pausing
  // keeps the iterator, so the next tick takes this result instead of reading past it.
  #pendingNext?: {
    iterator: AsyncIterator<Readonly<IteratorResult>>;
    result: ReturnType<AsyncIterator<Readonly<IteratorResult>>["next"]>;
  };
  // Wakes a tick waiting on a slow read when a new state is requested
  #wakeTick?: () => void;

  #blockLoader?: BlockLoader;
  #blockLoadingProcess?: Promise<void>;

  // Unbuffered reads (block loading, range and backfill reads). Shares the playback source's parsed
  // channels, which its initialize() and waitForUpdate() parse for all readers.
  readonly #unbufferedSource: IDeserializedIterableSource;
  /** Reads ranges that playback has cached from there, others like #unbufferedSource */
  readonly #cachedRangeSource: Pick<IDeserializedIterableSource, "messageIterator">;
  /** Range reads (getBatchIterator) that start together share one pass over the recording */
  readonly #rangeReads = new SharedRangeReads(
    (topics, range, abort) =>
      this.#cachedRangeSource.messageIterator({
        topics,
        consumptionType: "full",
        ...range,
        // Closing the player (e.g. switching data sources) stops reads nobody cancelled
        abort: AbortSignal.any([abort, this.#closeAbort.signal]),
      }),
    () =>
      this.#start && this.#end
        ? { start: this.#start, end: this.#end, playhead: this.#currentTime ?? this.#start }
        : undefined,
  );
  // #unbufferedSource once initialized
  #messageRangeSource?: IDeserializedIterableSource;
  #samplingEnabled: boolean = false;

  #queueEmitState: ReturnType<typeof debouncePromise>;

  readonly #sourceId: string;

  #metadata: readonly Metadata[] = Object.freeze([]);

  #untilTime?: Time;
  /** Playing until a time close by (see STEP_TICK_MS) */
  #isStep = false;

  /** Promise that resolves when the player is closed. Only used for testing currently */
  public readonly isClosed: Promise<void>;
  readonly #resolveIsClosed: () => void;

  public constructor(options: IterablePlayerOptions) {
    const {
      urlParams,
      source,
      name,
      enablePreload,
      sourceId,
      readAheadDuration = { sec: 10, nsec: 0 },
      expandBackfill,
    } = options;

    this.#iterableSource = source;
    if (source.sourceType === "deserialized") {
      const bufferImpl = new BufferedIterableSource(source, {
        maxCacheSizeBytes: DESERIALIZED_PLAYBACK_CACHE_BYTES,
      });
      this.#bufferImpl = bufferImpl;
      this.#bufferedSource = bufferImpl;
      this.#unbufferedSource = source;
      this.#cachedRangeSource = {
        messageIterator: (args: MessageIteratorArgs) =>
          bufferImpl.readCached(args) ?? source.messageIterator(args),
      };
    } else {
      const bufferInterface = new BufferedIterableSource(source, {
        readAheadDuration,
        maxCacheSizeBytes: PLAYBACK_CACHE_BYTES,
      });
      this.#bufferImpl = bufferInterface;
      this.#deserializingSource = new DeserializingIterableSource(bufferInterface);
      this.#bufferedSource = this.#deserializingSource;
      this.#unbufferedSource = this.#deserializingSource.withSource(source);
      this.#cachedRangeSource = this.#deserializingSource.withSource({
        initialize: async () => await source.initialize(),
        getBackfillMessages: async (args) => await source.getBackfillMessages(args),
        messageIterator: (args: MessageIteratorArgs) =>
          bufferInterface.readCached(args) ?? source.messageIterator(args),
      });
    }

    this.#name = name;
    this.#urlParams = urlParams;

    this.#enablePreload = enablePreload ?? true;
    this.#sourceId = sourceId;
    this.#expandBackfill = expandBackfill;

    ({ promise: this.isClosed, resolve: this.#resolveIsClosed } = Promise.withResolvers<void>());

    // Wrap emitStateImpl in a debouncePromise for our states to call. Since we can emit from states
    // or from block loading updates we use debouncePromise to guard against concurrent emits.
    this.#queueEmitState = debouncePromise(this.#emitStateImpl.bind(this));
  }

  public setListener(listener: (playerState: PlayerState) => Promise<void>): void {
    if (this.#listener) {
      throw new Error("Cannot setListener again");
    }
    this.#listener = listener;
    this.#setState("initialize");
  }

  public startPlayback(): void {
    this.#startPlayImpl();
  }

  public playUntil(time: Time): void {
    // A skimming iterator leaves messages out; a step must show the ones at its target
    const skimInterval = this.#playbackIterator ? this.#playbackSkimInterval : this.#skimInterval();
    if (skimInterval && !this.#isPlaying) {
      this.seekPlayback(time);
      return;
    }
    this.#startPlayImpl({ untilTime: time });
  }

  #startPlayImpl(opt?: { untilTime: Time }): void {
    this.#playedToEnd = false;
    if (this.#isPlaying || this.#untilTime != undefined || !this.#start || !this.#end) {
      return;
    }

    if (opt?.untilTime) {
      const from = this.#seekTarget ?? this.#currentTime;
      if (from && compare(opt.untilTime, from) <= 0) {
        // Reached already: at the end of a cut, stepping from a time shown before the latest one, or
        // before where a pending seek goes
        return;
      }
      this.#untilTime = clampTime(opt.untilTime, this.#start, this.#end);
    }
    this.#isStep =
      this.#untilTime != undefined &&
      this.#currentTime != undefined &&
      toMillis(subtract(this.#untilTime, this.#currentTime)) <= STEP_TICK_MS;
    this.#isPlaying = true;

    // If we are idling (or about to) we can start playing, if we have another next state queued we
    // let that state finish and it will see that we should be playing
    if (this.#nextState === "idle" || (this.#state === "idle" && !this.#nextState)) {
      this.#setState("play");
    } else if (
      this.#state === "reset-playback-iterator" &&
      !this.#nextState &&
      this.#unshownTopics().size === 0
    ) {
      // Don't wait for what the pause loads: playing goes on without it
      this.#setState("reset-playback-iterator");
    } else {
      this.#queueEmitState(); // update isPlaying state to UI
    }
  }

  public pausePlayback(): void {
    this.#playedToEnd = false;
    if (!this.#isPlaying) {
      return;
    }
    // clear out last tick millis so we don't read a huge chunk when we unpause
    this.#lastTickMillis = undefined;
    this.#isPlaying = false;
    this.#untilTime = undefined;
    this.#lastRangeMillis = undefined;
    if (this.#state === "play") {
      this.#setState(this.#hasUnshownMessages() ? "reset-playback-iterator" : "idle");
    } else {
      this.#queueEmitState(); // update isPlaying state to UI
    }
  }

  // Skim interval of the current playback iterator; the iterator is reset when speed changes it
  #playbackSkimInterval: Time | undefined;
  // Skim updates per second of the current playback iterator
  #playbackSkimUpdatesPerSec = SKIM_UPDATES_PER_SEC;
  // Checks in a row that kept up since the iterator was made
  #skimKeptUpChecks = 0;
  // Lowered when the source can't deliver skim updates in time (e.g. a slow remote file)
  #skimUpdatesPerSec = SKIM_UPDATES_PER_SEC;
  // Wall clock and playback time at the start of the current keep-up check
  #skimCheck: { wallMs: number; time: Time } | undefined;

  #skimInterval(updatesPerSec = this.#skimUpdatesPerSec): Time | undefined {
    if (this.#speed < SKIM_MIN_SPEED) {
      return undefined;
    }
    return fromNanoSec(BigInt(Math.round((this.#speed * 1e9) / updatesPerSec)));
  }

  /** Whether the playback iterator's skim interval is out of date and worth a reset */
  #skimIntervalChanged(): boolean {
    const stepUpPending =
      this.#skimUpdatesPerSec > this.#playbackSkimUpdatesPerSec &&
      this.#skimKeptUpChecks < SKIM_STEP_UP_CHECKS;
    const updatesPerSec = stepUpPending ? this.#playbackSkimUpdatesPerSec : this.#skimUpdatesPerSec;
    return !_.isEqual(this.#playbackSkimInterval, this.#skimInterval(updatesPerSec));
  }

  #startSkim(): void {
    this.#playbackSkimInterval = this.#skimInterval();
    this.#playbackSkimUpdatesPerSec = this.#skimUpdatesPerSec;
    this.#skimKeptUpChecks = 0;
  }

  /**
   * Each skim update costs about the same to read, so when the source can't deliver them in time,
   * take fewer, larger steps instead of playing slower than the selected speed. When it keeps up
   * again (e.g. after a network hiccup), take more steps again.
   */
  #adaptSkimRate(): void {
    if (!this.#playbackSkimInterval || !this.#currentTime) {
      return;
    }
    const now = Date.now();
    if (!this.#skimCheck) {
      this.#skimCheck = { wallMs: now, time: this.#currentTime };
      return;
    }
    const wallSec = (now - this.#skimCheck.wallMs) / 1000;
    if (wallSec < SKIM_ADAPT_WINDOW_SEC) {
      return;
    }
    const playedSec = Number(toNanoSec(this.#currentTime) - toNanoSec(this.#skimCheck.time)) / 1e9;
    const achieved = playedSec / (wallSec * this.#speed);
    this.#skimCheck = { wallMs: now, time: this.#currentTime };
    // From the iterator's rate: that is what was measured, and a pending step up stays one step
    const current = this.#playbackSkimUpdatesPerSec;
    if (achieved < SKIM_MIN_ACHIEVED_SPEED) {
      this.#skimUpdatesPerSec = Math.max(1, Math.floor(current * achieved));
      this.#skimKeptUpChecks = 0;
    } else if (achieved >= SKIM_RECOVERED_SPEED) {
      this.#skimUpdatesPerSec = Math.min(SKIM_UPDATES_PER_SEC, Math.ceil(current * SKIM_STEP_UP));
      this.#skimKeptUpChecks++;
    } else {
      this.#skimKeptUpChecks = 0;
    }
  }

  public setPlaybackSpeed(speed: number): void {
    this.#lastRangeMillis = undefined;
    this.#speed = speed;
    this.#skimUpdatesPerSec = SKIM_UPDATES_PER_SEC;
    this.#skimCheck = undefined;
    this.#bufferImpl.setPlaybackSpeed(speed);

    // Queue event state update to update speed in player state to UI
    this.#queueEmitState();
  }

  public setCompareOffsets(offsetsSec: readonly number[], request: number): void {
    // The source reports the moved sides as an update (see #followSourceUpdates)
    this.#iterableSource.setCompareOffsets?.(offsetsSec, request).catch((error: unknown) => {
      log.error("Failed to move compared recordings", error);
    });
  }

  public seekPlayback(time: Time): void {
    this.#playedToEnd = false;
    // Wait to perform seek until initialization is complete
    if (this.#state === "preinit" || this.#state === "initialize") {
      log.debug(`Ignoring seek, state=${this.#state}`);
      this.#seekTarget = time;
      return;
    }

    if (!this.#start || !this.#end) {
      throw new Error("invariant: initialized but no start/end set");
    }

    // Limit seek to within the valid range
    const targetTime = clampTime(time, this.#start, this.#end);

    // We are already seeking to this time, no need to reset seeking
    if (this.#seekTarget && compare(this.#seekTarget, targetTime) === 0) {
      log.debug(`Ignoring seek, already seeking to this time`);
      return;
    }

    // We are already at this time, no need to reset seeking. Not while another seek is pending:
    // seeking back to where playback still is must cancel it.
    if (!this.#seekTarget && this.#currentTime && compare(this.#currentTime, targetTime) === 0) {
      log.debug(`Ignoring seek, already at this time`);
      return;
    }

    this.#seekTarget = targetTime;
    this.#shownTopics = undefined;
    this.#untilTime = undefined;
    this.#lastTickMillis = undefined;
    this.#lastRangeMillis = undefined;

    // Dragging the timeline seeks faster than a slow source loads. Stopping the loading seek for
    // every newer one would show nothing until the drag ends, so it gets a limited time to finish
    // and show; the newest position loads after it.
    if (
      this.#seekLoadStart != undefined &&
      (this.#nextState == undefined || this.#nextState === "seek-backfill")
    ) {
      const remainingMs = SEEK_SHOW_LIMIT_MS - (performance.now() - this.#seekLoadStart);
      if (remainingMs > 0) {
        this.#nextState = "seek-backfill";
        this.#seekLoadLimit ??= setTimeout(() => {
          this.#abort?.abort();
        }, remainingMs);
        return;
      }
    }

    this.#setState("seek-backfill");
  }

  public setSubscriptions(
    newSubscriptions: SubscribePayload[],
    generation?: number,
    { load, resend = [] }: SetSubscriptionsOptions = {},
  ): void {
    log.debug("set subscriptions", newSubscriptions);
    this.#subscriptions = applySamplingGuardToSubscriptions(newSubscriptions);
    this.#samplingEnabled = this.#subscriptions.some(
      (subscription) => subscription.samplingRequest?.mode === "latest-per-render-tick",
    );
    // Warn once when sampling is requested on a deserialized source, where it is not supported.
    // Sampling (latest-per-render-tick) is only implemented for serialized sources via
    // DeserializingIterableSource. For deserialized sources all messages are yielded as-is.
    if (!this.#samplingEnabled && this.#deserializingSource == undefined) {
      log.debug(
        "latest-per-render-tick sampling is not supported for deserialized sources. Messages will be delivered without sampling.",
      );
    }
    if (!this.#samplingEnabled) {
      this.#deserializingSource?.setSamplingWindowEnd(undefined);
    }

    const allTopics: TopicSelection = new Map(
      this.#subscriptions.map((subscription) => [subscription.topic, subscription]),
    );
    const preloadTopics = new Map(
      filterMap(this.#subscriptions, (sub) =>
        sub.preloadType === "full" ? [sub.topic, sub] : undefined,
      ),
    );

    // If there are no changes to topics there's no reason to perform a "seek" to trigger loading
    if (
      (resend.length === 0 || this.#isPlaying) &&
      sameTopicSelection(allTopics, this.#allTopics) &&
      sameTopicSelection(preloadTopics, this.#preloadTopics)
    ) {
      this.#generationOf.set(this.#allTopics, generation);
      return;
    }

    // Playback goes on without a seek, and loads what an added topic needs (see #unshownTopics)
    if (load === "missing" || this.#isPlaying) {
      this.#updateShownTopics(allTopics, resend);
    } else {
      this.#shownTopics = undefined;
    }
    this.#allTopics = allTopics;
    this.#generationOf.set(allTopics, generation);
    this.#preloadTopics = preloadTopics;

    this.#blockLoader?.setTopics(this.#preloadTopics);

    // If the player is playing, the playing state will detect any subscription changes and adjust
    // iterators accordingly. However if we are idle or already seeking then we need to manually
    // trigger the backfill.
    if (
      this.#state === "idle" ||
      this.#state === "seek-backfill" ||
      this.#state === "play" ||
      this.#state === "start-play" ||
      this.#state === "reset-playback-iterator"
    ) {
      if (!this.#isPlaying && this.#currentTime) {
        this.#seekTarget ??= this.#currentTime;
        this.#untilTime = undefined;
        this.#lastTickMillis = undefined;
        this.#lastRangeMillis = undefined;

        // Trigger a seek backfill to load any missing messages and reset the forward iterator
        this.#setState("seek-backfill");
      }
    }
  }

  /** Keep the shown topics that need no new load with the new subscriptions, if any */
  #updateShownTopics(allTopics: TopicSelection, resend: readonly string[]): void {
    const shownTopics = this.#shownTopics;
    if (!shownTopics) {
      return;
    }
    for (const [topic, subscription] of allTopics) {
      // What a topic pairs with depends on another topic's message
      if (!hasPairsOf(shownTopics.get(topic), subscription)) {
        this.#shownTopics = undefined;
        return;
      }
    }
    for (const [topic, loadedFor] of shownTopics) {
      const subscription = allTopics.get(topic);
      if (!subscription || !subscriptionCovers(loadedFor, subscription) || resend.includes(topic)) {
        shownTopics.delete(topic);
      }
    }
  }

  /**
   * Marks topics as shown once the messages loaded for `topics` are emitted, except those that the
   * subscriptions changed for meanwhile. `shownTopics`: a new map once all topics were loaded.
   */
  #markShown(topics: TopicSelection, shownTopics = this.#shownTopics): void {
    this.#shownTopics = shownTopics;
    for (const [topic, loadedFor] of topics) {
      const subscription = this.#allTopics.get(topic);
      if (
        subscription &&
        shownTopics?.has(topic) === false &&
        subscriptionCovers(loadedFor, subscription) &&
        hasPairsOf(loadedFor, subscription)
      ) {
        shownTopics.set(topic, loadedFor);
      }
    }
  }

  /** Keeps what was read for `topics`, the latest up to LOADED_MESSAGES_BYTES */
  #keepLoadedMessages(topics: TopicSelection, messages: MessageEvent[], time: Time): void {
    if (!this.#loadedMessagesTime || compare(this.#loadedMessagesTime, time) !== 0) {
      this.#loadedMessages.clear();
      this.#loadedMessagesTime = time;
    }
    const byTopic = Map.groupBy(messages, (message) => message.topic);
    for (const [topic, subscription] of topics) {
      this.#loadedMessages.delete(topic);
      // A pair's messages depend on other topics
      if (!subscription.pairsWith) {
        this.#loadedMessages.set(topic, { subscription, messages: byTopic.get(topic) ?? [] });
      }
    }
    let bytes = 0;
    for (const [topic, { messages: kept }] of [...this.#loadedMessages].reverse()) {
      bytes += _.sumBy(kept, (message) => message.sizeInBytes);
      if (bytes > LOADED_MESSAGES_BYTES) {
        this.#loadedMessages.delete(topic);
      }
    }
  }

  /** The kept messages of `topics` at `time`, and the topics to read */
  #takeLoadedMessages(
    topics: TopicSelection,
    time: Time,
  ): { messages: MessageEvent[]; missing: TopicSelection } {
    const messages: MessageEvent[] = [];
    const missing: TopicSelection = new Map();
    const isSameTime =
      this.#loadedMessagesTime != undefined && compare(this.#loadedMessagesTime, time) === 0;
    for (const [topic, subscription] of topics) {
      const loaded = isSameTime ? this.#loadedMessages.get(topic) : undefined;
      if (
        loaded &&
        !subscription.pairsWith &&
        subscriptionCovers(loaded.subscription, subscription)
      ) {
        messages.push(...loaded.messages);
      } else {
        missing.set(topic, subscription);
      }
    }
    return { messages, missing };
  }

  public async getTopicCoverage(args: TopicCoverageArgs): Promise<CoverageSpan[] | undefined> {
    return await this.#iterableSource.getTopicCoverage?.(args);
  }

  public getInspectionIterator(
    topics: readonly string[],
    options?: InspectionIteratorOptions,
  ): AsyncIterableIterator<Readonly<IteratorResult>> | undefined {
    if (!this.#messageRangeSource) {
      return undefined;
    }
    const { fields, ...range } = options ?? {};
    const source = this.#iterableSource;
    const deserializingSource = this.#deserializingSource;
    const iterator = source.messageIterator({
      topics: new Map(topics.map((topic) => [topic, { topic }])),
      consumptionType: "full",
      ...range,
    });
    const readFields = (event: MessageEvent): unknown => {
      if (!fields) {
        return undefined;
      }
      try {
        const message = deserializingSource
          ? deserializingSource.decode(event.topic, event.message as Uint8Array)
          : event.message;
        return pickFields(message as Record<string, unknown>, fields);
      } catch (error) {
        log.debug("Could not read message fields", error);
        return undefined;
      }
    };
    return (async function* () {
      for await (const item of iterator) {
        if (item.type !== "message-event") {
          yield item;
          continue;
        }
        const event = item.msgEvent;
        const serializedSizeInBytes =
          source.sourceType === "serialized"
            ? (event.message as Uint8Array).byteLength
            : event.serializedSizeInBytes;
        yield {
          type: "message-event" as const,
          msgEvent: {
            ...event,
            message: readFields(event),
            serializedSizeInBytes,
          },
        };
      }
    })();
  }

  public getBatchIterator(
    topic: string,
    options?: BatchIteratorOptions,
  ): AsyncIterableIterator<Readonly<IteratorResult>> | undefined {
    if (!this.#messageRangeSource) {
      return undefined;
    }
    return this.#rangeReads.read(
      topic,
      { start: options?.start, end: options?.end },
      { playheadFirst: options?.playheadFirst },
    );
  }

  // Reuses #messageRangeSource (already independent of the live playback cursor/state machine,
  // same source instance used by getBatchIterator) so point-in-time reads never interfere with
  // seeking/backfilling the live playhead and can safely run concurrently with each other.
  public async getBackfillMessages(args: GetBackfillMessagesArgs): Promise<MessageEvent[]> {
    return (await this.#messageRangeSource?.getBackfillMessages(args)) ?? [];
  }

  public setParameter(_key: string, _value: ParameterValue): void {
    throw new Error("Parameter editing is not supported by this data source");
  }

  public publish(_payload: PublishPayload): void {
    throw new Error("Publishing is not supported by this data source");
  }

  public async callService(): Promise<unknown> {
    throw new Error("Service calls are not supported by this data source");
  }

  public close(): void {
    this.#closeAbort.abort();
    this.#setState("close");
  }

  public getMetadata(): ReadonlyArray<Readonly<Metadata>> {
    return this.#metadata;
  }

  /** Whether a state transition has been requested. Used to re-check after awaiting; reading
   * through a method avoids the type checker narrowing `#nextState` to a constant across `await`
   * boundaries */
  #hasPendingState(): boolean {
    return this.#nextState != undefined;
  }

  /** Request the state to switch to newState */
  #setState(newState: IterablePlayerState) {
    // nothing should override closing the player, also once closing has started
    if (this.#isClosing()) {
      return;
    }
    // A pending seek or iterator reset reads #isPlaying when done and goes on to play or idle
    // itself; pausing or playing must not drop it. A seek resets the iterator too.
    if (
      ((newState === "idle" || newState === "play") &&
        (this.#nextState === "seek-backfill" || this.#nextState === "reset-playback-iterator")) ||
      (newState === "reset-playback-iterator" && this.#nextState === "seek-backfill")
    ) {
      this.#queueEmitState();
      return;
    }
    log.debug(`Set next state: ${newState}`);
    this.#nextState = newState;
    this.#wakeTick?.();
    this.#abort?.abort();
    this.#abort = undefined;
    void this.#runState();
  }

  /**
   * Run the requested state while there is a state to run.
   *
   * Ensures that only one state is running at a time.
   * */
  async #runState() {
    if (this.#runningState) {
      return;
    }

    this.#runningState = true;
    try {
      while (this.#nextState) {
        const state = (this.#state = this.#nextState);
        this.#nextState = undefined;

        log.debug(`Start state: ${state}`);

        // If we are going into a state other than play or idle we throw away the playback iterator since
        // we will need to make a new one.
        if (state !== "idle" && state !== "play" && this.#playbackIterator) {
          log.debug("Ending playback iterator because next state is not IDLE or PLAY");
          await this.#endPlaybackIterator();
        }

        switch (state) {
          case "preinit":
            this.#queueEmitState();
            break;
          case "initialize":
            await this.#stateInitialize();
            break;
          case "start-play":
            await this.#stateStartPlay();
            break;
          case "idle":
            await this.#stateIdle();
            break;
          case "seek-backfill":
            // We allow aborting requests when moving on to the next state
            await this.#stateSeekBackfill();
            break;
          case "play":
            await this.#statePlay();
            break;
          case "close":
            await this.#stateClose();
            break;
          case "reset-playback-iterator":
            await this.#stateResetPlaybackIterator();
        }

        log.debug(`Done state ${state}`);
      }
    } catch (e: unknown) {
      const err = toError(e);
      log.error(err);
      this.#setError(err.message, err);
      this.#queueEmitState();
    } finally {
      this.#runningState = false;
    }
    // A state that threw stops the loop above; closing must still run to free the source
    if (this.#nextState === "close") {
      void this.#runState();
    }
  }

  #setError(message: string, error?: Error): void {
    this.#hasError = true;
    this.#alertManager.addAlert("global-error", {
      severity: "error",
      message,
      error,
    });
    this.#isPlaying = false;
  }

  // Initialize the source and player members
  async #stateInitialize(): Promise<void> {
    // emit state indicating start of initialization
    this.#queueEmitState();

    try {
      this.#applyInitialization(await this.#bufferedSource.initialize());
      this.#presence = PlayerPresence.PRESENT;
    } catch (error) {
      this.#setError(`Error initializing: ${toError(error).message}`, toError(error));
    }
    this.#queueEmitState();

    if (!this.#hasError && this.#start) {
      // Wait a bit until panels have had the chance to subscribe to topics before we start
      // playback. Built-in decoders load meanwhile, so the first frame is not dropped; closing the
      // player ends that wait.
      await Promise.all([
        delay(START_DELAY_MS),
        preloadCloudini(this.#providerTopics, this.#closeAbort.signal),
        preloadDraco(this.#providerTopics, this.#closeAbort.signal),
      ]);
      if (this.#isClosing()) {
        return;
      }

      this.#blockLoader?.setTopics(this.#preloadTopics);

      // Block loadings is constantly running and tries to keep the preloaded messages in memory
      this.#blockLoadingProcess = this.#startBlockLoading().catch((err: unknown) => {
        this.#setError(toError(err).message, toError(err));
      });

      // Only now: an update replaces the block loader, which must not race its first start above
      void this.#followSourceUpdates();

      this.#setState("start-play");
    }
  }

  /**
   * Applies each update of a source that grows after initialize() (e.g. a file whose index is
   * still being built): the new time range, topics and alerts, a block loader for the new range,
   * and a playback iterator that reads past the old end.
   */
  async #followSourceUpdates(): Promise<void> {
    try {
      for (;;) {
        const update = await this.#bufferedSource.waitForUpdate?.();
        if (!update || this.#isClosing()) {
          return;
        }
        await this.#blockLoader?.stopLoading();
        await this.#blockLoadingProcess;
        if (this.#isClosing()) {
          return;
        }
        this.#shownTopics = undefined;
        this.#loadedMessages.clear();
        this.#rangeReads.clear();
        this.#sourceUpdateCount++;
        // Preloaded blocks are kept, except where the source has new messages
        const keepBlocks =
          update.updatedRanges != undefined &&
          (this.#blockLoader?.grow(update.start, update.end, update.updatedRanges) ?? false);
        this.#alertManager.removeAlerts((id) => id.startsWith("init-alert-"));
        this.#applyInitialization(update, { keepBlocks });
        this.#blockLoader?.setTopics(this.#preloadTopics);
        this.#blockLoadingProcess = this.#startBlockLoading().catch((err: unknown) => {
          this.#setError(toError(err).message, toError(err));
        });
        // Playback that ran out of data goes on into the new data
        this.#isPlaying ||= this.#playedToEnd;
        this.#playedToEnd = false;
        if (this.#nextState === "seek-backfill") {
          // The pending seek resets the playback iterator on the new range. A seek it lets finish
          // (see seekPlayback) may read messages from before they moved: stop it
          if (update.updatedRanges == undefined) {
            this.#abort?.abort();
          }
          this.#queueEmitState();
        } else if (update.updatedRanges == undefined && this.#state === "seek-backfill") {
          // The running seek may read messages from before they moved: run it again
          this.#setState("seek-backfill");
        } else if (
          update.updatedRanges == undefined &&
          this.#currentTime &&
          (this.#state === "idle" ||
            this.#state === "play" ||
            this.#state === "reset-playback-iterator")
        ) {
          // Any message may have moved (e.g. a compared recording was moved in time): panels
          // still show the old ones, so load the current moment again like a seek to it
          this.#lastMessageEvent = undefined;
          this.#seekTarget = this.#currentTime;
          // A playUntil limit stays: the playhead doesn't move
          this.#lastTickMillis = undefined;
          this.#lastRangeMillis = undefined;
          this.#setState("seek-backfill");
        } else if (this.#state === "idle" || this.#state === "play") {
          // The current iterator ends at the old end
          this.#lastMessageEvent = undefined;
          this.#setState("reset-playback-iterator");
        } else {
          // e.g. start-play reading with an iterator that ends at the old end; it resets when done
          this.#playbackIteratorStale = true;
          this.#queueEmitState();
        }
      }
    } catch (error) {
      log.error("Source update failed", error);
    }
  }

  #isClosing(): boolean {
    return this.#state === "close" || this.#nextState === "close";
  }

  /** `keepBlocks`: the block loader was grown to this range already; only update its topics */
  #applyInitialization(initResult: Initialization, { keepBlocks = false } = {}): void {
    const {
      start,
      end,
      topics,
      profile,
      topicStats,
      alerts,
      publishersByTopic,
      datatypes,
      name,
      metadata,
    } = initResult;

    // Prior to initialization, the seekTarget may have been set to an out-of-bounds value
    // This brings the value in bounds
    if (this.#seekTarget) {
      this.#seekTarget = clampTime(this.#seekTarget, start, end);
    }

    this.#metadata = metadata ?? [];

    // This freezing has to be done here, in the main thread.
    // If it is done inside the web worker, it will be serialized and deserialized
    // and will lose the frozen attributes.
    freezeMetadata(this.#metadata);

    this.#profile = profile;
    this.#capabilities = [
      PLAYER_CAPABILITIES.setSpeed,
      PLAYER_CAPABILITIES.playbackControl,
      ...(initResult.indexedBackfill === true ? [PLAYER_CAPABILITIES.indexedBackfill] : []),
    ];
    this.#recordingFiles = initResult.recordingFiles;
    this.#compareSides = initResult.compareSides;
    this.#compareRequest = initResult.compareRequest;
    this.#start = start;
    this.#currentTime = this.#currentTime
      ? clampTime(this.#currentTime, start, end)
      : (this.#seekTarget ?? start);
    this.#end = end;
    this.#publishedTopics = publishersByTopic;
    this.#providerDatatypes = datatypes;
    this.#name = name ?? this.#name;

    // Studio does not like duplicate topics or topics with different datatypes
    // Check for duplicates or for mismatched datatypes
    const uniqueTopics = new Map<string, Topic>();
    this.#providerTopicStats = topicStats;

    for (const topic of topics) {
      const existingTopic = uniqueTopics.get(topic.name);
      if (existingTopic) {
        alerts.push({
          severity: "warn",
          message: `Inconsistent datatype for topic: ${topic.name}`,
          tip: `Topic ${topic.name} has messages with multiple datatypes: ${existingTopic.schemaName}, ${topic.schemaName}. This may result in errors during visualization.`,
        });
        continue;
      }
      uniqueTopics.set(topic.name, topic);
    }

    this.#providerTopics = Array.from(uniqueTopics.values());

    let idx = 0;
    for (const alert of alerts) {
      this.#alertManager.addAlert(`init-alert-${idx}`, alert);
      idx += 1;
    }

    this.#messageRangeSource = this.#unbufferedSource;

    if (!keepBlocks && this.#enablePreload) {
      // --- setup block loader which loads messages for _full_ subscriptions in the "background"
      try {
        this.#blockLoader = new BlockLoader({
          cacheSizeBytes: DEFAULT_CACHE_SIZE_BYTES,
          source: this.#messageRangeSource,
          start: this.#start,
          end: this.#end,
          maxBlocks: MAX_BLOCKS,
          minBlockDurationNs: MIN_MEM_CACHE_BLOCK_SIZE_NS,
          alertManager: this.#alertManager,
        });
      } catch (err: unknown) {
        log.error(err);

        const startStr = toRFC3339String(this.#start);
        const endStr = toRFC3339String(this.#end);

        this.#alertManager.addAlert("block-loader", {
          severity: "warn",
          message: "Failed to initialize message preloading",
          tip: `The start (${startStr}) and end (${endStr}) of your data is too far apart.`,
          error: toError(err),
        });
      }
    }
  }

  async #resetPlaybackIterator() {
    this.#playbackIteratorStale = false;
    // The new iterator reads again from just after the current time: a message the old one read
    // ahead (e.g. by a tick interrupted for this reset) would be emitted twice
    this.#lastMessageEvent = undefined;
    if (!this.#currentTime) {
      throw new Error("Invariant: Tried to reset playback iterator with no current time.");
    }

    if (!this.#start) {
      throw new Error("Invariant: Tried to reset playback iterator with no start time.");
    }

    // When resetting the iterator to the start of the source, we must not add 1 ns otherwise we
    // might skip messages whose timestamp is equal to the source start time.
    const next =
      compare(this.#currentTime, this.#start) === 0
        ? this.#start
        : add(this.#currentTime, { sec: 0, nsec: 1 });

    log.debug("Ending previous iterator");
    await this.#endPlaybackIterator();
    await this.#bufferImpl.stopProducer();
    this.#lastStamp = undefined;

    log.debug("Initializing forward iterator from", next);
    this.#startSkim();
    this.#playbackTopics = this.#allTopics;
    this.#playbackIterator = this.#bufferedSource.messageIterator({
      topics: this.#allTopics,
      start: next,
      consumptionType: "partial",
      skimInterval: this.#playbackSkimInterval,
    });
  }

  /**
   * Ends the playback iterator. Ending an async generator waits for a next() still in flight (from
   * a tick a state change interrupted), which a stalled read (a remote file still loading) would
   * hold until the data arrives; stopping the producer first aborts that read and settles it.
   */
  async #endPlaybackIterator(): Promise<void> {
    const iterator = this.#playbackIterator;
    const reading = this.#pendingNext?.iterator === iterator;
    this.#playbackIterator = undefined;
    this.#pendingNext = undefined;
    if (!iterator) {
      return;
    }
    if (reading) {
      await this.#bufferImpl.stopProducer();
    }
    await iterator.return?.();
  }

  async #stateResetPlaybackIterator() {
    if (!this.#currentTime) {
      throw new Error("Invariant: Tried to reset playback iterator with no current time.");
    }

    await this.#loadUnshownMessages();
    if (this.#hasPendingState()) {
      return;
    }
    await this.#resetPlaybackIterator();
    this.#playOrIdle();
  }

  /** Go on to play or idle, once what a topic added or a pause meanwhile needs is loaded too */
  #playOrIdle(): void {
    if (this.#isPlaying ? this.#unshownTopics().size > 0 : this.#hasUnshownMessages()) {
      this.#setState("reset-playback-iterator");
    } else {
      this.#setState(this.#isPlaying ? "play" : "idle");
    }
  }

  /** Whether panels may show older messages than the last ones at the playhead */
  #hasUnshownMessages(): boolean {
    return this.#skimShown != undefined || this.#unshownTopics().size > 0;
  }

  /** Topics subscribed to since the last frame was loaded */
  #unshownTopics(): TopicSelection {
    return new Map([...this.#allTopics].filter(([topic]) => !this.#messagesTopics.has(topic)));
  }

  /**
   * Shows the last messages at the playhead that reading on from there would leave out: those of
   * topics added during playback (e.g. a map published once), and once paused, those that skimming
   * skipped. This is no seek for panels: they keep what they show.
   */
  async #loadUnshownMessages(): Promise<void> {
    const topics = this.#allTopics;
    const added = this.#unshownTopics();
    const skimShown = this.#isPlaying ? undefined : this.#skimShown;
    const time = this.#currentTime;
    const sourceUpdateCount = this.#sourceUpdateCount;
    if (!time || (added.size === 0 && !skimShown)) {
      return;
    }
    if (!this.#isPlaying) {
      // Show the pause before a slow read ends
      this.#queueEmitState();
    }
    const bufferingTimeout = setTimeout(() => {
      this.#presence = PlayerPresence.BUFFERING;
      this.#queueEmitState();
    }, 500);
    this.#abort = new AbortController();
    const abortSignal = this.#abort.signal;
    try {
      const backfill = await this.#getBackfillMessages(
        skimShown ? topics : added,
        time,
        abortSignal,
      );
      const unshown = backfill.filter(
        ({ topic, receiveTime }) =>
          !skimShown ||
          added.has(topic) ||
          compare(receiveTime, skimShown.latest.get(topic) ?? skimShown.since) > 0,
      );
      const messages = this.#expandBackfill
        ? await this.#expandBackfill(unshown, this.#cachedRangeSource, () => abortSignal)
        : unshown;
      // The previous messages may still wait for a slow listener
      await this.#queueEmitState.currentPromise;
      if (this.#hasPendingState()) {
        return;
      }
      this.#messages = messages;
      this.#messagesTopics = topics;
      if (skimShown) {
        this.#skimShown = undefined;
        if (this.#sourceUpdateCount === sourceUpdateCount) {
          this.#markShown(topics, new Map());
        }
      } else {
        this.#markShown(added);
      }
      for (const { topic, receiveTime } of unshown) {
        this.#skimShown?.latest.set(topic, receiveTime);
      }
      // Playback goes on from here, without catching up on the time this took
      this.#lastTickMillis = undefined;
      this.#presence = PlayerPresence.PRESENT;
      this.#queueEmitState();
    } catch (e: unknown) {
      const err = toError(e);
      if (!this.#hasPendingState() || err.name !== "AbortError") {
        throw err;
      }
    } finally {
      clearTimeout(bufferingTimeout);
      this.#abort = undefined;
    }
  }

  // Read a small amount of data from the data source with the hope of producing a message or two.
  // Without an initial read, the user would be looking at a blank layout since no messages have yet
  // been delivered.
  async #stateStartPlay() {
    if (!this.#start || !this.#end) {
      throw new Error("Invariant: start and end must be set");
    }

    // If we have a target seek time, the seekPlayback function will take care of backfilling messages.
    if (this.#seekTarget) {
      this.#setState("seek-backfill");
      return;
    }

    const stopTime = clampTime(
      add(this.#start, fromNanoSec(SEEK_ON_START_NS)),
      this.#start,
      this.#end,
    );
    if (this.#samplingEnabled) {
      this.#deserializingSource?.setSamplingWindowEnd(stopTime);
    }

    log.debug(`Playing from ${toString(this.#start)} to ${toString(stopTime)}`);

    if (this.#playbackIterator) {
      throw new Error("Invariant. playbackIterator was already set");
    }

    log.debug("Initializing forward iterator from", this.#start);
    this.#startSkim();
    this.#playbackTopics = this.#allTopics;
    this.#playbackIterator = this.#bufferedSource.messageIterator({
      topics: this.#allTopics,
      start: this.#start,
      consumptionType: "partial",
      skimInterval: this.#playbackSkimInterval,
    });

    this.#lastMessageEvent = undefined;
    this.#messages = [];
    const sourceUpdateCount = this.#sourceUpdateCount;

    const messageEvents: MessageEvent[] = [];

    // If we take too long to read the data, we set the player into a BUFFERING presence. This
    // indicates that the player is waiting to load more data.
    const tickTimeout = setTimeout(() => {
      this.#presence = PlayerPresence.BUFFERING;
      this.#queueEmitState();
    }, 100);

    try {
      for (;;) {
        const result = await this.#playbackIterator.next();
        if (result.done === true) {
          break;
        }
        const iterResult = result.value;
        // Bail if a new state is requested while we are loading messages
        // This usually happens when seeking before the initial load is complete
        if (this.#nextState) {
          return;
        }

        if (iterResult.type === "alert") {
          this.#alertManager.addAlert(`connid-${iterResult.connectionId}`, iterResult.alert);
          continue;
        }

        if (iterResult.type === "stamp" && compare(iterResult.stamp, stopTime) >= 0) {
          if (!this.#lastStamp || compare(iterResult.stamp, this.#lastStamp) > 0) {
            this.#lastStamp = iterResult.stamp;
          }
          break;
        }

        if (iterResult.type === "message-event") {
          // The message is past the tick end time, we need to save it for next tick
          if (compare(iterResult.msgEvent.receiveTime, stopTime) > 0) {
            this.#lastMessageEvent = iterResult.msgEvent;
            break;
          }

          messageEvents.push(iterResult.msgEvent);
        }
      }
    } finally {
      clearTimeout(tickTimeout);
    }

    this.#currentTime = stopTime;
    this.#messages = messageEvents;
    this.#messagesTopics = this.#playbackTopics;
    if (this.#sourceUpdateCount === sourceUpdateCount) {
      // Everything from the start of the recording on was read
      this.#markShown(this.#playbackTopics, new Map());
    }
    this.#presence = PlayerPresence.PRESENT;
    this.#queueEmitState();
    if (this.#playbackIteratorStale) {
      // The source grew while reading; the new iterator re-reads anything saved past stopTime
      this.#lastMessageEvent = undefined;
      this.#setState("reset-playback-iterator");
      return;
    }
    // `startPlayback()` may have been called while still in "initialize"/"start-play" setting `#isPlaying` before we ever reach "idle". Honor it
    // here instead of always going idle
    this.#playOrIdle();
  }

  /**
   * The last message per topic in `topics` at `time`, and for topics read as another topic's
   * modifier arguments (`pairsWith`) also the one that topic's message pairs with, as playing up to
   * `time` would have delivered it
   */
  async #getBackfillMessages(
    topics: TopicSelection,
    time: Time,
    abortSignal: AbortSignal,
  ): Promise<MessageEvent[]> {
    const latest = await this.#backfillAt(topics, time, abortSignal);
    const latestByTopic = new Map(latest.map((event) => [event.topic, event.receiveTime]));
    const pairsByTime = new Map<bigint, { time: Time; topics: TopicSelection }>();
    for (const [topic, subscription] of topics) {
      const own = latestByTopic.get(topic);
      for (const reader of subscription.pairsWith ?? []) {
        const at = latestByTopic.get(reader);
        // A reader message after `topic`'s latest pairs with that one, already backfilled
        if (own && at && compare(at, own) < 0) {
          const key = toNanoSec(at);
          const pair = pairsByTime.get(key) ?? { time: at, topics: new Map() };
          pair.topics.set(topic, subscription);
          pairsByTime.set(key, pair);
        }
      }
    }
    const paired = await Promise.all(
      [...pairsByTime.values()].map(
        async (pair) => await this.#backfillAt(pair.topics, pair.time, abortSignal),
      ),
    );
    return _.uniqBy(
      latest.concat(...paired),
      (event) => `${event.topic}@${toNanoSec(event.receiveTime)}`,
    ).sort((a, b) => compare(a.receiveTime, b.receiveTime));
  }

  /** The last message per topic at `time`: preloaded ones from the blocks, others read */
  async #backfillAt(
    topics: TopicSelection,
    time: Time,
    abortSignal: AbortSignal,
  ): Promise<MessageEvent[]> {
    const fromBlocks = this.#blockLoader?.getBackfillMessages(topics, time) ?? {
      messages: [],
      missing: topics,
    };
    if (fromBlocks.missing.size === 0) {
      return fromBlocks.messages;
    }
    const read = await this.#bufferedSource.getBackfillMessages({
      topics: fromBlocks.missing,
      time,
      abortSignal,
    });
    return fromBlocks.messages.concat(read);
  }

  // Process a seek request. The seek is performed by requesting a getBackfillMessages from the source.
  // This provides the last message on all subscribed topics.
  async #stateSeekBackfill() {
    if (!this.#start || !this.#end) {
      throw new Error("invariant: stateSeekBackfill prior to initialization");
    }

    if (!this.#seekTarget) {
      return;
    }

    const topics = this.#allTopics;
    const shownTopics = this.#shownTopics;
    // Ensure the seek time is always within the data source bounds. Added topics are loaded where
    // the shown ones are: a tick that ended after a pause may have moved the playhead since.
    const targetTime = clampTime(
      (shownTopics && this.#currentTime) ?? this.#seekTarget,
      this.#start,
      this.#end,
    );

    this.#lastMessageEvent = undefined;
    const isSeek = shownTopics == undefined;
    const sourceUpdateCount = this.#sourceUpdateCount;
    const topicsToLoad = isSeek
      ? topics
      : new Map([...topics].filter(([topic]) => !shownTopics.has(topic)));

    // If the backfill does not complete within 100 milliseconds, we emit with no messages to
    // indicate buffering. This provides feedback to the user that we've acknowledged their seek
    // request but haven't loaded the data.
    //
    // Note: we explicitly avoid setting _lastSeekEmitTime so panels do not reset visualizations
    const seekAckTimeout = setTimeout(() => {
      // A slow listener has not taken the previous seek's messages yet: they must still show
      if (this.#hasSeekMessagesToEmit) {
        return;
      }
      this.#presence = PlayerPresence.BUFFERING;
      if (isSeek) {
        this.#messages = [];
      }
      this.#currentTime = targetTime;
      this.#queueEmitState();
    }, 100);

    try {
      this.#abort = new AbortController();
      // #setState() aborts and drops #abort, so keep this seek's signal
      const abortSignal = this.#abort.signal;
      // A seek must not wait for added topics, which it loads itself
      this.#seekLoadStart = isSeek ? performance.now() : undefined;
      const loaded = isSeek ? undefined : this.#takeLoadedMessages(topicsToLoad, targetTime);
      const backfillMessages = await this.#getBackfillMessages(
        loaded?.missing ?? topicsToLoad,
        targetTime,
        abortSignal,
      );
      // An optional, source-supplied hook may expand the backfill before emit (e.g. replaying a
      // video GOP so a P/B-frame is decodable). When no hook is supplied the raw backfill is used
      // unchanged, keeping the player itself free of codec-specific knowledge.
      const read = this.#expandBackfill
        ? await this.#expandBackfill(backfillMessages, this.#cachedRangeSource, () => abortSignal)
        : backfillMessages;
      const messages =
        loaded && loaded.messages.length > 0
          ? loaded.messages.concat(read).sort((a, b) => compare(a.receiveTime, b.receiveTime))
          : read;

      // We've successfully loaded the messages and will emit those, no longer need the ackTimeout
      clearTimeout(seekAckTimeout);
      this.#endSeekLoad();

      // A newer seek let this one finish (see seekPlayback): show it, the newer one loads next
      if (this.#nextState === "seek-backfill" && !abortSignal.aborted) {
        this.#messages = messages;
        this.#messagesTopics = topics;
        this.#currentTime = targetTime;
        this.#lastSeekEmitTime = this.#seekEmitTimeAfterShownSeek();
        this.#hasSeekMessagesToEmit = true;
        this.#isAfterShownSeek = true;
        this.#presence = PlayerPresence.PRESENT;
        this.#queueEmitState();
        return;
      }

      if (!isSeek) {
        // The previous messages may still wait for a slow listener, and don't load again
        await this.#queueEmitState.currentPromise;
      }
      if (this.#hasPendingState()) {
        return;
      }

      this.#messages = messages;
      this.#messagesTopics = topics;
      this.#currentTime = targetTime;
      if (this.#sourceUpdateCount === sourceUpdateCount) {
        // Topics that were shown may have been reset meanwhile: then all load again
        this.#markShown(topics, shownTopics ? this.#shownTopics : new Map());
        if (!this.#isPlaying) {
          this.#keepLoadedMessages(loaded?.missing ?? topicsToLoad, read, targetTime);
        }
      }
      if (isSeek) {
        this.#lastSeekEmitTime = this.#isAfterShownSeek
          ? this.#seekEmitTimeAfterShownSeek()
          : Date.now();
        this.#isAfterShownSeek = false;
      }
      this.#presence = PlayerPresence.PRESENT;
      this.#queueEmitState();
      this.#skimShown = undefined;
      if (!isSeek && !this.#isPlaying && topicsToLoad.size > 0) {
        // Added for a quick look: reading ahead would mostly be for nothing. Playback starts reading
        // when it goes on, or when a topic change ends the look.
        this.#setState("idle");
        return;
      }
      await this.#resetPlaybackIterator();

      // When seeking while playing, park the cursor on the seek target until the emitted frame is
      // actually rendered. The render barrier (the panel `done` callback) now waits for in-flight
      // video decode, so awaiting the emit blocks here until the seek frame is painted instead of
      // resuming playback and racing the video forward to catch up.
      if (this.#isPlaying) {
        await this.#queueEmitState.currentPromise;
        if (this.#hasPendingState()) {
          return;
        }
        this.#lastTickMillis = undefined;
        this.#lastRangeMillis = undefined;
      }

      // A state asked for meanwhile (e.g. the seek again after a source update) wins
      if (this.#hasPendingState()) {
        return;
      }
      this.#playOrIdle();
    } catch (e: unknown) {
      const err = toError(e);
      if (this.#nextState && err.name === "AbortError") {
        log.debug("Aborted backfill");
      } else {
        throw err;
      }
    } finally {
      // Unless the next state is a seek backfill, we clear the seek target since we have finished seeking
      if (this.#nextState !== "seek-backfill") {
        this.#seekTarget = undefined;
      }
      clearTimeout(seekAckTimeout);
      this.#endSeekLoad();
      this.#abort = undefined;
    }
  }

  /**
   * The time of a seek that follows a shown one (see seekPlayback). The two may finish within the
   * same millisecond and must still differ, or panels keep the state of the first.
   */
  #seekEmitTimeAfterShownSeek(): number {
    return Math.max(Date.now(), this.#lastSeekEmitTime + 1);
  }

  #endSeekLoad(): void {
    this.#seekLoadStart = undefined;
    clearTimeout(this.#seekLoadLimit);
    this.#seekLoadLimit = undefined;
  }

  /** Emit the player state to the registered listener */
  async #emitStateImpl() {
    if (!this.#listener) {
      return;
    }

    if (this.#loadedRangesChanged) {
      this.#loadedRangesChanged = false;
      this.#progress = {
        fullyLoadedFractionRanges: this.#bufferImpl.loadedRanges(),
        messageCache: this.#progress.messageCache,
        memoryInfo: {
          ...this.#progress.memoryInfo,
          [MEMORY_INFO_BUFFERED_MSGS]: this.#bufferImpl.getCacheSize(),
        },
      };
    }

    if (this.#hasError) {
      await this.#listener({
        name: this.#name,
        presence: PlayerPresence.ERROR,
        progress: {},
        capabilities: this.#capabilities,
        profile: this.#profile,
        playerId: this.#id,
        activeData: undefined,
        alerts: this.#alertManager.alerts(),
        urlState: {
          sourceId: this.#sourceId,
          parameters: this.#urlParams,
        },
      });
      return;
    }

    const messages = this.#messages;
    this.#hasSeekMessagesToEmit = false;

    // After we emit the messages we clear the outgoing message array so we do not emit the messages again
    // Use a stable EMPTY_ARRAY so we don't keep emitting a new messages reference as if messages have changed
    this.#messages = EMPTY_ARRAY;

    let activeData: PlayerStateActiveData | undefined;
    if (this.#start && this.#end && this.#currentTime) {
      // Preloading follows what is shown
      this.#blockLoader?.setPlayhead(this.#currentTime);
      activeData = {
        messages,
        totalBytesReceived: this.#receivedBytes,
        currentTime: this.#currentTime,
        startTime: this.#start,
        endTime: this.#end,
        isPlaying: this.#isPlaying,
        speed: this.#speed,
        ...(this.#skimShown && { hasSkippedMessages: true }),
        lastSeekTime: this.#lastSeekEmitTime,
        topics: this.#providerTopics,
        topicStats: this.#providerTopicStats,
        recordingFiles: this.#recordingFiles,
        compareSides: this.#compareSides,
        compareRequest: this.#compareRequest,
        subscriptionGeneration: this.#generationOf.get(this.#messagesTopics),
        datatypes: this.#providerDatatypes,
        publishedTopics: this.#publishedTopics,
      };
    }

    const data: PlayerState = {
      name: this.#name,
      presence: this.#presence,
      progress: this.#progress,
      capabilities: this.#capabilities,
      profile: this.#profile,
      playerId: this.#id,
      alerts: this.#alertManager.alerts(),
      activeData,
      urlState: {
        sourceId: this.#sourceId,
        parameters: this.#urlParams,
      },
    };

    await this.#listener(data);
  }

  /**
   * Run one tick loop by reading from the message iterator a "tick" worth of messages.
   * */
  async #tick(): Promise<void> {
    if (!this.#isPlaying) {
      return;
    }
    if (!this.#start || !this.#end) {
      throw new Error("Invariant: start & end should be set before tick()");
    }

    // compute how long of a time range we want to read by taking into account
    // the time since our last read and how fast we're currently playing back
    const tickTime = performance.now();
    const durationMillis =
      this.#lastTickMillis != undefined && this.#lastTickMillis !== 0
        ? tickTime - this.#lastTickMillis
        : 20;
    this.#lastTickMillis = tickTime;

    // Read at most 300ms of wall time worth of messages, otherwise things can get out of control if
    // rendering is very slow. Also, smooth over the range that we request, so that a single slow frame won't
    // cause the next frame to also be unnecessarily slow by increasing the frame size.
    let rangeMillis = Math.min(durationMillis, 300) * this.#speed;
    if (this.#lastRangeMillis != undefined) {
      rangeMillis = this.#lastRangeMillis * 0.9 + rangeMillis * 0.1;
    }
    this.#lastRangeMillis = rangeMillis;
    if (this.#isStep && this.#untilTime) {
      rangeMillis = STEP_TICK_MS;
    }

    if (!this.#currentTime) {
      throw new Error("Invariant: Tried to play with no current time.");
    }

    // The end time when we want to stop reading messages and emit state for the tick
    // The end time is inclusive.
    const targetTime = add(this.#currentTime, fromMillis(rangeMillis));
    const end: Time = clampTime(targetTime, this.#start, this.#untilTime ?? this.#end);
    if (this.#samplingEnabled) {
      this.#deserializingSource?.setSamplingWindowEnd(end);
    }

    // If a lastStamp is available from the previous tick we check the stamp against our current
    // tick's end time. If this stamp is after our current tick's end time then we don't need to
    // read any messages and can shortcut the rest of the logic to set the current time to the tick
    // end time and queue an emit.
    //
    // If we have a lastStamp but it isn't after the tick end, then we clear it and proceed with the
    // tick logic.
    if (this.#lastStamp) {
      if (compare(this.#lastStamp, end) >= 0) {
        // Wait for the previous render frame to finish
        await this.#queueEmitState.currentPromise;

        this.#currentTime = end;
        this.#messages = [];
        this.#queueEmitState();
        if (this.#untilTime && compare(this.#currentTime, this.#untilTime) >= 0) {
          this.pausePlayback();
        }
        return;
      }

      this.#lastStamp = undefined;
    }

    const msgEvents: MessageEvent[] = [];

    // When ending the previous tick, we might have already read a message from the iterator which
    // belongs to our tick. This logic brings that message into our current batch of message events.
    if (this.#lastMessageEvent) {
      // If the last message we saw is still ahead of the tick end time, we don't emit anything
      if (compare(this.#lastMessageEvent.receiveTime, end) > 0) {
        // Wait for the previous render frame to finish
        await this.#queueEmitState.currentPromise;

        this.#currentTime = end;
        this.#messages = msgEvents;
        this.#queueEmitState();

        if (this.#untilTime && compare(this.#currentTime, this.#untilTime) >= 0) {
          this.pausePlayback();
        }
        return;
      }

      msgEvents.push(this.#lastMessageEvent);
      this.#lastMessageEvent = undefined;
    }

    // If we take too long to read the tick data, we set the player into a BUFFERING presence. This
    // indicates that the player is waiting to load more data. When the tick finally finishes, we
    // clear this timeout.
    const tickTimeout = setTimeout(() => {
      this.#presence = PlayerPresence.BUFFERING;
      this.#queueEmitState();
    }, 500);

    const woken = new Promise<"woken">((resolve) => {
      this.#wakeTick = () => {
        resolve("woken");
      };
    });

    try {
      // Read from the iterator through the end of the tick time
      for (;;) {
        const iterator = this.#playbackIterator;
        if (!iterator) {
          throw new Error("Invariant. this._playbackIterator is undefined.");
        }

        if (this.#pendingNext?.iterator !== iterator) {
          const result = iterator.next();
          // An abandoned read of a replaced iterator must not become an unhandled rejection
          result.catch(() => {});
          this.#pendingNext = { iterator, result };
        }
        // A slow read (remote file still loading) must not hold off pause or seek
        const result = await Promise.race([this.#pendingNext.result, woken]);
        if (result === "woken") {
          break;
        }
        this.#pendingNext = undefined;
        if (result.done === true) {
          break;
        }
        const iterResult = result.value;

        if (iterResult.type === "alert") {
          this.#alertManager.addAlert(`connid-${iterResult.connectionId}`, iterResult.alert);
        } else if (iterResult.type === "stamp" && compare(iterResult.stamp, end) >= 0) {
          this.#lastStamp = iterResult.stamp;
          break;
        } else if (iterResult.type === "message-event") {
          // The message is past the tick end time, we need to save it for next tick
          if (compare(iterResult.msgEvent.receiveTime, end) > 0) {
            this.#lastMessageEvent = iterResult.msgEvent;
            break;
          }

          msgEvents.push(iterResult.msgEvent);
        }

        // Checked after keeping the result: a pause keeps this iterator, so nothing read from it
        // may be dropped
        if (this.#nextState) {
          break;
        }
      }
    } finally {
      clearTimeout(tickTimeout);
      this.#wakeTick = undefined;
    }

    // Set the presence back to PRESENT since we are no longer buffering
    this.#presence = PlayerPresence.PRESENT;

    let tickEnd = end;
    if (this.#nextState) {
      const lastRead = msgEvents.at(-1);
      // Other states replace the iterator. Idle/play resume it, so emit what was read and stop the
      // playhead at it; the next tick continues from there.
      if ((this.#nextState !== "idle" && this.#nextState !== "play") || !lastRead) {
        return;
      }
      tickEnd = lastRead.receiveTime;
      // Another topic's message at that time may not be read yet
      this.#shownTopics = undefined;
    }

    // Wait on any active emit state to finish as part of this tick
    // Without waiting on the emit state to finish we might drop messages since our emitState
    // might get debounced
    await this.#queueEmitState.currentPromise;

    this.#currentTime = tickEnd;
    if (this.#playbackSkimInterval) {
      // It leaves out messages
      this.#shownTopics = undefined;
    }
    if (this.#skimShown) {
      for (const { topic, receiveTime } of msgEvents) {
        this.#skimShown.latest.set(topic, receiveTime);
      }
    }
    this.#messages = msgEvents;
    this.#messagesTopics = this.#playbackTopics;
    this.#queueEmitState();

    // This tick has reached the end of the untilTime so we go back to pause
    if (this.#untilTime && compare(this.#currentTime, this.#untilTime) >= 0) {
      this.pausePlayback();
    }
  }

  async #stateIdle() {
    if (this.#abort != undefined) {
      throw new Error("Invariant: some other abort controller exists");
    }

    this.#isPlaying = false;
    this.#presence = PlayerPresence.PRESENT;

    // set the latest value of the loaded ranges for the next emit state
    this.#progress = {
      ...this.#progress,
      fullyLoadedFractionRanges: this.#bufferImpl.loadedRanges(),
      messageCache: this.#progress.messageCache,
    };

    const abort = (this.#abort = new AbortController());
    const aborted = new Promise((resolve) => {
      abort.signal.addEventListener("abort", resolve);
    });

    const rangeChangeHandler = () => {
      this.#loadedRangesChanged = true;
      this.#queueEmitState();
    };

    // While idle, the buffered source might still be loading and we still want to update downstream
    // with the new ranges we've buffered. This event will update progress and queue state emits
    this.#bufferImpl.on("loadedRangesChange", rangeChangeHandler);

    this.#queueEmitState();
    await aborted;
    this.#bufferImpl.off("loadedRangesChange", rangeChangeHandler);
  }

  async #statePlay() {
    this.#presence = PlayerPresence.PRESENT;

    if (!this.#currentTime) {
      throw new Error("Invariant: currentTime not set before statePlay");
    }
    if (!this.#start || !this.#end) {
      throw new Error("Invariant: start & end should be set before statePlay");
    }

    this.#skimCheck = undefined;
    this.#loadedMessages.clear();
    if (!this.#playbackIterator) {
      // After a quick look. Comes back here, once topics added meanwhile are loaded too
      this.#setState("reset-playback-iterator");
      return;
    }
    if (this.#playbackSkimInterval) {
      this.#skimShown ??= { since: this.#currentTime, latest: new Map() };
    }

    try {
      while (this.#isPlaying && !this.#hasError && !this.#nextState) {
        if (compare(this.#currentTime, this.#end) >= 0) {
          this.#playedToEnd = true;
          // Playback has ended. Reset internal trackers for maintaining the playback speed.
          this.#lastTickMillis = undefined;
          this.#lastRangeMillis = undefined;
          this.#lastStamp = undefined;
          if (this.#messagesTopics !== this.#allTopics) {
            // Subscriptions changed at the very end: no message is left that would show the new ones
            this.#isPlaying = false;
            this.#seekTarget = this.#currentTime;
            this.#setState("seek-backfill");
            return;
          }
          this.#isPlaying = false;
          this.#setState(this.#hasUnshownMessages() ? "reset-playback-iterator" : "idle");
          return;
        }

        const start = Date.now();

        await this.#tick();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions
        if (this.#nextState) {
          return;
        }

        // Update with the latest loaded ranges from the buffered source
        // The messageCache is updated separately by block loader events
        this.#progress = {
          fullyLoadedFractionRanges: this.#bufferImpl.loadedRanges(),
          messageCache: this.#progress.messageCache,
          memoryInfo: {
            ...this.#progress.memoryInfo,
            [MEMORY_INFO_BUFFERED_MSGS]: this.#bufferImpl.getCacheSize(),
          },
        };

        this.#adaptSkimRate();

        // If subscriptions or the skim interval changed, update to the new subscriptions
        if (this.#allTopics !== this.#playbackTopics || this.#skimIntervalChanged()) {
          // Discard any last message event since the new iterator will repeat it
          this.#lastMessageEvent = undefined;

          // Bail playback and reset the playback iterator when topics have changed so we can load
          // the new topics
          this.#setState("reset-playback-iterator");
          return;
        }

        const time = Date.now() - start;
        // Sleep a little so we never burn in a tight loop. The frame pace itself comes from the
        // listener, which resolves once per display frame (or message rate), so keep this below
        // one frame even on 240 Hz displays.
        if (time < MIN_TICK_MS) {
          await delay(MIN_TICK_MS - time);
        }
      }
      if (!this.#hasError && !this.#hasPendingState()) {
        // Paused before playback got here
        this.#playOrIdle();
      }
    } catch (e: unknown) {
      const err = toError(e);
      this.#setError(err.message, err);
      this.#queueEmitState();
    }
  }

  async #stateClose() {
    this.#isPlaying = false;

    try {
      await this.#blockLoader?.stopLoading();
      await this.#blockLoadingProcess;
      await this.#bufferImpl.terminate();
      await this.#playbackIterator?.return?.();
    } finally {
      // Always free the source (e.g. its worker), even if stopping reading failed
      this.#playbackIterator = undefined;
      try {
        await this.#iterableSource.terminate?.();
      } finally {
        this.#resolveIsClosed();
      }
    }
  }

  async #startBlockLoading() {
    await this.#blockLoader?.startLoading({
      progress: async (progress) => {
        this.#progress = {
          fullyLoadedFractionRanges: this.#progress.fullyLoadedFractionRanges,
          messageCache: progress.messageCache,
          memoryInfo: {
            // From the start, so that no row of Playback Performance appears later
            [MEMORY_INFO_BUFFERED_MSGS]: this.#bufferImpl.getCacheSize(),
            ...this.#progress.memoryInfo,
            ...progress.memoryInfo,
          },
        };
        // If we are in playback, we will let playback queue state updates
        if (this.#state === "play") {
          return;
        }

        this.#queueEmitState();
      },
    });
  }
}
