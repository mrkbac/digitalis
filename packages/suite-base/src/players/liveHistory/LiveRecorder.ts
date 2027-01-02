// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";
import { Time, fromNanoSec, toNanoSec } from "@foxglove/rostime";

import Log from "@digitalis/log";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { LIVE_RECORDING_DEFAULT_MIB, liveHistorySettings } from "./liveHistorySettings";
import type { LiveRecorderWorker, RecorderChannel, RecorderMessage } from "./liveRecorder.worker";
import type { ReadCursor } from "./liveRecordingFiles";
import {
  evictClips,
  evictLiveRecordings,
  liveMachine,
  liveRecordingName,
  liveSourceUrl,
  moveLiveRecordingsToFolder,
} from "./liveRecordings";

/** Received messages are handed to the worker in batches on this cadence. */
const POST_INTERVAL_MS = 500;
/** How often the disk budget is enforced while recording. */
const EVICT_INTERVAL_MS = 60_000;
const MIB = 1024 * 1024;
/**
 * Past this much data waiting for the worker (it can't keep up, e.g. while it starts or with a very
 * fast stream), new messages are skipped until half of it is written.
 */
const MAX_BACKLOG_BYTES = 256 * MIB;

/** Reads hand back pages of about this much data, so a long range never sits in memory at once. */
const READ_PAGE_BYTES = 4 * MIB;

const log = Log.getLogger(__filename);

const budgetBytes = (): number => liveHistorySettings.getState().diskMiB * MIB;

/**
 * Records one live session to MCAP files in browser storage, and reads it back. A file starts on
 * the first message; the caller closes it when a connection ends, and the next connection's first
 * message starts a new one. A file that grows past half the disk budget is closed and recording
 * continues in a new one, so the oldest part of a long session can be evicted. Everything recorded
 * since construction (minus evicted files) can be read back until `stop()`.
 * Failures are reported once through `onError` and recording stops; the connection is unaffected.
 * Skipping messages because the worker is behind is reported through `onBehind`, once per gap.
 */
export class LiveRecorder {
  /** What the session is connected to; part of the file name and its MCAP metadata. */
  #source: { url: string; serverName?: string };
  #worker = new Worker(new URL("./liveRecorder.worker", import.meta.url));
  #remote = Comlink.wrap<LiveRecorderWorker>(this.#worker);
  #channelKeys = new Map<RecorderChannel, number>();
  #pending: RecorderMessage[] = [];
  #sequence = 0;
  /** Bytes handed to the worker or waiting to be, not yet written. */
  #backlogBytes = 0;
  /** Size of the file being written, as last reported by the worker. */
  #activeBytes = 0;
  /** Bumped per file, so sizes reported for a closed file are ignored. */
  #file = 0;
  /** A file is being written, or on its way to be: started, and not finished yet. */
  #open = false;
  /**
   * The last start or finish of a file. Later calls wait for it, so a file's messages reach the
   * worker after it started and before it is finished, however long opening it takes.
   */
  #ready: Promise<void> = Promise.resolve();
  // Armed only while messages wait, so an idle connection doesn't wake up twice a second.
  #postTimer?: ReturnType<typeof setTimeout>;
  #evictTimer?: ReturnType<typeof setInterval>;
  #failed = false;
  /** Settles on a failure: the worker is gone then and never answers the calls it still had. */
  #failure = Promise.withResolvers<void>();
  /** Skipping messages until the backlog drains. */
  #behind = false;
  /** Set once stop() begins, so a late batch result can't start a new file. */
  #stopped = false;
  /** Oldest recorded receive time that can be read back, as last reported by the worker. */
  #startNs?: bigint;
  #profile: string;
  #clip?: string;
  #onError: (error: unknown) => void;
  #onBehind: () => void;
  #onHeldDeleted: (count: number) => void;

  public constructor({
    profile,
    source,
    clip,
    onError,
    onBehind = () => {},
    onHeldDeleted = () => {},
  }: {
    profile: string | undefined;
    source: { url: string; serverName?: string };
    /**
     * Label of an alert: records the clip of it, a single file with the limits of clips (see
     * evictClips), also while recording is off.
     */
    clip?: string;
    onError: (error: unknown) => void;
    onBehind?: () => void;
    /** Recordings waiting for the picked folder were deleted to fit browser storage. */
    onHeldDeleted?: (count: number) => void;
  }) {
    this.#profile = profile ?? "";
    this.#source = source;
    this.#clip = clip;
    this.#onError = onError;
    this.#onBehind = onBehind;
    this.#onHeldDeleted = onHeldDeleted;
  }

  #newName(): string {
    return liveRecordingName(new Date(), liveMachine(this.#source.url), undefined, this.#clip);
  }

  #sourceMetadata(): Record<string, string> {
    const { serverName } = this.#source;
    const url = liveSourceUrl(this.#source.url);
    return {
      url,
      ...(serverName && { serverName }),
      ...(this.#clip != undefined && { alert: this.#clip }),
    };
  }

  /** `channel` must be the same object for every message of a channel. */
  public record(
    channel: RecorderChannel,
    receiveTime: Time,
    data: Uint8Array,
    publishTime: Time = receiveTime,
  ): void {
    if (this.#failed) {
      return;
    }
    // A channel's first message is kept while behind: latched topics (static transforms, a robot
    // description) arrive once, right after subscribing, while the writer may still be starting.
    // Up to twice the cap, so many new channels can't grow the backlog without bound.
    const firstOfChannel =
      !this.#channelKeys.has(channel) &&
      this.#backlogBytes + data.byteLength <= 2 * MAX_BACKLOG_BYTES;
    if (
      !firstOfChannel &&
      (this.#behind || this.#backlogBytes + data.byteLength > MAX_BACKLOG_BYTES)
    ) {
      if (this.#backlogBytes > MAX_BACKLOG_BYTES / 2) {
        if (!this.#behind) {
          this.#behind = true;
          this.#onBehind();
        }
        return;
      }
      this.#behind = false;
    }
    if (!this.#open) {
      this.#open = true;
      this.#ready = this.#call(async () => {
        await this.#remote.start(this.#newName(), this.#profile, this.#sourceMetadata());
      });
      this.#evictTimer = setInterval(() => void this.#enforceBudget(), EVICT_INTERVAL_MS);
      void this.#enforceBudget();
    }
    let key = this.#channelKeys.get(channel);
    if (key == undefined) {
      key = this.#channelKeys.size;
      this.#channelKeys.set(channel, key);
      const channelKey = key;
      void this.#call(async () => {
        await this.#remote.addChannel(channelKey, channel);
      });
    }
    this.#pending.push({
      channel: key,
      logTime: toNanoSec(receiveTime),
      publishTime: toNanoSec(publishTime),
      sequence: this.#sequence++,
      data,
    });
    this.#backlogBytes += data.byteLength;
    if (!this.#stopped) {
      this.#postTimer ??= setTimeout(this.#post, POST_INTERVAL_MS);
    }
  }

  /**
   * Finish the file being written, e.g. when the connection ends; the next message starts a new
   * one. What was recorded can still be read back.
   */
  public async close(): Promise<void> {
    await this.#finish("keep");
  }

  /** Recording stopped after an error; a new recorder may succeed (e.g. after space was freed). */
  public failed(): boolean {
    return this.#failed;
  }

  /**
   * Oldest receive time that can be read back; undefined while nothing is recorded, and after a
   * failure (the worker is gone, so nothing can be read back).
   */
  public startTime(): Time | undefined {
    return this.#failed || this.#startNs == undefined ? undefined : fromNanoSec(this.#startNs);
  }

  /**
   * Recorded messages received in [start, end] on `topics`, oldest first and decoded with the
   * recording's own schemas, a page at a time. Ends early, without an error, if reading fails.
   */
  public async *read(
    start: Time,
    end: Time,
    topics: readonly string[],
  ): AsyncGenerator<MessageEvent[]> {
    let from: ReadCursor | undefined;
    do {
      const after = from;
      const page = await this.#query(
        async () =>
          await this.#remote.read(
            toNanoSec(start),
            toNanoSec(end),
            [...topics],
            READ_PAGE_BYTES,
            after,
          ),
      );
      if (!page) {
        return;
      }
      yield page.messages;
      from = page.next;
    } while (from);
  }

  /**
   * For a seek to `at`: per topic its last recorded message up to `at`, and for transform topics
   * the last one per frame of `knownFrames` (by topic). Oldest first.
   */
  public async backfill(
    at: Time,
    topics: readonly string[],
    knownFrames: Record<string, string[]>,
  ): Promise<MessageEvent[]> {
    return (
      (await this.#query(
        async () => await this.#remote.backfill(toNanoSec(at), [...topics], knownFrames),
      )) ?? []
    );
  }

  /**
   * Stop reading back what was recorded so far, e.g. after the clock was reset: finishes the file
   * being written, so what comes next starts a new one.
   */
  public async forget(): Promise<void> {
    await this.#finish("forget");
  }

  /**
   * Finish the file being written; with "forget", the worker also stops reading back everything
   * recorded so far, in the same call, queued before the next file's start.
   */
  async #finish(recorded: "keep" | "forget"): Promise<void> {
    const forget = recorded === "forget";
    if (this.#stopped) {
      return;
    }
    const open = this.#open;
    if (!open && !forget) {
      return;
    }
    if (open) {
      this.#post();
      clearInterval(this.#evictTimer);
      this.#evictTimer = undefined;
      this.#file++;
      this.#activeBytes = 0;
      this.#channelKeys.clear();
      this.#open = false;
    }
    if (forget) {
      this.#startNs = undefined;
    }
    this.#ready = this.#finishFile(async () => {
      if (forget) {
        await this.#remote.forget();
        // Appends queued before it reported the old start
        this.#startNs = undefined;
      } else {
        await this.#remote.stop();
      }
    });
    await this.#ready;
    if (open) {
      await moveLiveRecordingsToFolder().catch(() => {});
      await this.#enforceBudget();
    }
  }

  /** Write what is pending, finish the file and move it to the recording folder if there is one. */
  public async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#postTimer);
    clearInterval(this.#evictTimer);
    if (this.#open) {
      this.#post();
      await this.#finishFile(async () => {
        await this.#remote.stop();
      });
      this.#activeBytes = 0;
      await moveLiveRecordingsToFolder().catch(() => {});
      await this.#enforceBudget();
    } else {
      await this.#ready; // the last file may still be finishing
    }
    this.#remote[Comlink.releaseProxy]();
    this.#worker.terminate();
  }

  #post = (): void => {
    clearTimeout(this.#postTimer);
    this.#postTimer = undefined;
    if (this.#pending.length === 0) {
      return;
    }
    const messages = this.#pending;
    this.#pending = [];
    const file = this.#file;
    const bytes = messages.reduce((sum, msg) => sum + msg.data.byteLength, 0);
    void this.#call(async () => {
      const { size, startNs } = await this.#remote.append(messages);
      this.#startNs = startNs;
      this.#backlogBytes -= bytes;
      if (file === this.#file) {
        this.#activeBytes = size;
        const budget = budgetBytes();
        if (!this.#stopped && this.#clip == undefined && budget > 0 && size > budget / 2) {
          this.#rotate();
        }
      }
    });
  };

  /** Close the current file and continue in a new one. */
  #rotate(): void {
    this.#post();
    this.#file++;
    this.#activeBytes = 0;
    this.#channelKeys.clear();
    const name = this.#newName();
    void this.#call(async () => {
      // Sent together, so the worker runs them back to back, before any later batch.
      const stopped = this.#remote.stop();
      const started = this.#remote.start(name, this.#profile, this.#sourceMetadata());
      await stopped;
      await started;
      await moveLiveRecordingsToFolder().catch(() => {});
      await this.#enforceBudget();
    });
  }

  /** Evict older recordings so they and the file being written fit the budget. */
  async #enforceBudget(): Promise<void> {
    const budget = budgetBytes();
    if (this.#clip != undefined) {
      await evictClips(budget > 0 ? budget : LIVE_RECORDING_DEFAULT_MIB * MIB).catch(() => []);
      return;
    }
    // Off (0) means don't record, not "delete every recording".
    if (budget <= 0) {
      return;
    }
    // Nothing is deleted if eviction fails, e.g. the folder couldn't be looked up; next time.
    const { deleted, held } = await evictLiveRecordings(budget, this.#activeBytes).catch(() => ({
      deleted: [],
      held: false,
    }));
    if (deleted.length > 0) {
      if (held) {
        this.#onHeldDeleted(deleted.length);
      }
      // Evicted files can't be read back: the readable range now starts later
      this.#startNs = await this.#query(async () => await this.#remote.dropFiles(deleted));
    }
  }

  /**
   * A read of the recording. Waits for pending messages to reach the worker, so it sees them; gives
   * undefined if the recorder failed or stopped, or the read did. A failed read doesn't stop
   * recording.
   */
  async #query<T>(run: () => Promise<T>): Promise<T | undefined> {
    this.#post();
    await this.#ready;
    if (this.#failed || this.#stopped) {
      return undefined;
    }
    try {
      return await run();
    } catch (error) {
      log.warn("Reading the live recording failed", error);
      return undefined;
    }
  }

  /** Run worker calls in order; after the first failure, report it and drop the rest. */
  async #call(run: () => Promise<void>): Promise<void> {
    await this.#ready;
    if (this.#failed) {
      return;
    }
    try {
      await run();
    } catch (error) {
      this.#fail(error);
    }
  }

  /** A `#call` that finishes a file; also returns once recording failed. */
  async #finishFile(run: () => Promise<void>): Promise<void> {
    await Promise.race([this.#call(run), this.#failure.promise]);
  }

  /** Stop recording for good: report once, drop what is queued, end the worker (closes the file). */
  #fail(error: unknown): void {
    if (this.#failed) {
      return;
    }
    this.#failed = true;
    this.#pending = [];
    this.#backlogBytes = 0;
    clearTimeout(this.#postTimer);
    clearInterval(this.#evictTimer);
    this.#worker.terminate();
    this.#failure.resolve();
    this.#onError(error);
  }
}
