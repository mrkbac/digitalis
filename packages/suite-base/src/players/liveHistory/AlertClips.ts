// SPDX-License-Identifier: MPL-2.0

import { Time, fromNanoSec, toNanoSec } from "@foxglove/rostime";

import type { MessageEvent } from "@digitalis/suite-base/players/types";
import { toError } from "@digitalis/suite-base/util/toError";

import type { LiveHistoryBuffer } from "./LiveHistoryBuffer";
import type { LiveRecorder } from "./LiveRecorder";
import type { RecorderChannel } from "./liveRecorder.worker";

const SEC = 1_000_000_000n;
const MIB = 1024 * 1024;
/** Alerts during a clip make it longer, up to this length; the next alert starts a new one. */
export const MAX_CLIP_SEC = 300;
/** A clip ends once it has this much data. Up to half of it can come from before the alert. */
export const MAX_CLIP_BYTES = 256 * MIB;
/** So a value that keeps crossing its limit doesn't replace every older clip. */
export const MAX_CLIPS_PER_CONNECTION = 20;
const CHECK_INTERVAL_MS = 1000;
/** For a server whose clock stands still: the clip ends after this much longer than it should. */
const MAX_EXTRA_WAIT_MS = 30_000;

export type KeepLiveClipArgs = {
  /** When the alert fired */
  at: Time;
  beforeSec: number;
  afterSec: number;
  /** Names the clip, e.g. the label of the rule */
  label: string;
};

export type LiveClipResult =
  | {
      type: "kept";
      durationSec: number;
      /** Less than asked for: not in memory any more, too much data, or the connection ended */
      isPartial: boolean;
    }
  /** Part of another clip already, or past the limit, which was reported before */
  | { type: "covered" }
  | { type: "limit"; maxClips: number }
  /** From before the history in memory: only a live recording can have it */
  | { type: "tooOld" }
  | { type: "failed"; error: Error };

type RawMessage = { data: Uint8Array; channel: RecorderChannel };

type OpenClip = {
  recorder: Pick<LiveRecorder, "record" | "stop">;
  startNs: bigint;
  endNs: bigint;
  bytes: number;
  isPartial: boolean;
  isFinished: boolean;
  error?: Error;
  /** When it ends even if the server's clock doesn't get to its end */
  giveUpAtMs: number;
  timer: ReturnType<typeof setInterval>;
  result: PromiseWithResolvers<LiveClipResult>;
};

type CreateRecorder = (args: {
  label: string;
  onError: (error: unknown) => void;
  onBehind: () => void;
}) => OpenClip["recorder"];

/**
 * Keeps the time around alerts of a live session as files of their own. What was received before
 * the alert comes from the history in memory; both it and what follows go straight to the file, so
 * a clip being written holds no memory of its own.
 */
export class AlertClips {
  #history: LiveHistoryBuffer;
  #rawOf: (msg: MessageEvent) => RawMessage | undefined;
  #now: () => Time;
  #createRecorder: CreateRecorder;
  #open?: OpenClip;
  /** The time ranges kept so far, so replaying the history doesn't keep them again */
  #kept: { startNs: bigint; endNs: bigint }[] = [];
  #clipCount = 0;

  public constructor(args: {
    history: LiveHistoryBuffer;
    rawOf: (msg: MessageEvent) => RawMessage | undefined;
    now: () => Time;
    createRecorder: CreateRecorder;
  }) {
    this.#history = args.history;
    this.#rawOf = args.rawOf;
    this.#now = args.now;
    this.#createRecorder = args.createRecorder;
  }

  /**
   * Keep the time around an alert. Resolves once the clip is written, or right away if the alert
   * is part of one already.
   */
  public async keep({ at, beforeSec, afterSec, label }: KeepLiveClipArgs): Promise<LiveClipResult> {
    const atNs = toNanoSec(at);
    const startNs = atNs - secToNs(beforeSec);
    const endNs = atNs + secToNs(afterSec);
    const nowNs = toNanoSec(this.#now());
    const open = this.#open;
    if (atNs > nowNs) {
      return { type: "covered" }; // the clock was reset since; its clip ended then
    }
    if (open && atNs >= open.startNs && atNs <= open.endNs) {
      const maxEndNs = open.startNs + secToNs(MAX_CLIP_SEC);
      const newEndNs = max(open.endNs, min(endNs, maxEndNs));
      open.giveUpAtMs += nsToMs(newEndNs - open.endNs);
      open.endNs = newEndNs;
      return { type: "covered" };
    }
    if (this.#kept.some((kept) => atNs >= kept.startNs && atNs <= kept.endNs)) {
      return { type: "covered" };
    }
    if (atNs < toNanoSec(this.#history.startTime(this.#now()))) {
      return { type: "tooOld" };
    }
    if (this.#clipCount >= MAX_CLIPS_PER_CONNECTION) {
      const isFirst = this.#clipCount === MAX_CLIPS_PER_CONNECTION;
      this.#clipCount = MAX_CLIPS_PER_CONNECTION + 1;
      return isFirst ? { type: "limit", maxClips: MAX_CLIPS_PER_CONNECTION } : { type: "covered" };
    }
    this.#clipCount++;
    if (open && atNs < open.startNs) {
      // Seen while replaying the history: what there is of it goes to a clip beside the open one
      return await this.#start({
        startNs,
        endNs: min(endNs, nowNs),
        label,
        isCut: endNs > nowNs,
      });
    }
    this.#finish();
    return await this.#start({ startNs, endNs, label });
  }

  /** A message just received, in receive-time order and after it was added to the history. */
  public add({ channel, data }: RawMessage, receiveTime: Time, publishTime: Time): void {
    const clip = this.#open;
    if (!clip) {
      return;
    }
    if (toNanoSec(receiveTime) > clip.endNs) {
      this.#finish();
      return;
    }
    clip.bytes += data.byteLength;
    if (clip.bytes > MAX_CLIP_BYTES) {
      clip.isPartial = true;
      this.#finish();
      return;
    }
    clip.recorder.record(channel, receiveTime, data, publishTime);
  }

  /** The connection ended: what is there of the clip is kept. */
  public finish(): void {
    this.#finish();
  }

  /**
   * The history starts anew, e.g. after the clock was reset. The clips still count: a recording
   * played in a loop resets the clock each time.
   */
  public reset(): void {
    this.#finish();
    this.#kept = [];
  }

  async #start({
    startNs,
    endNs,
    label,
    isCut = false,
  }: {
    startNs: bigint;
    endNs: bigint;
    label: string;
    /** `endNs` is earlier than asked for */
    isCut?: boolean;
  }): Promise<LiveClipResult> {
    const nowNs = toNanoSec(this.#now());
    const fromNs = max(startNs, toNanoSec(this.#history.startTime(this.#now())));
    const before: { msg: MessageEvent; raw: RawMessage }[] = [];
    let bytes = 0;
    let firstNs = fromNs;
    // Newest first, so that the alert itself is in the clip when there is too much data
    const range = this.#history.range(fromNanoSec(fromNs), fromNanoSec(min(endNs, nowNs)));
    for (const msg of range.reverse()) {
      const raw = this.#rawOf(msg);
      if (!raw) {
        continue;
      }
      if (bytes + raw.data.byteLength > MAX_CLIP_BYTES / 2) {
        firstNs = toNanoSec(before.at(-1)?.msg.receiveTime ?? msg.receiveTime);
        break;
      }
      bytes += raw.data.byteLength;
      before.push({ msg, raw });
    }

    let clip: OpenClip | undefined;
    let createError: Error | undefined;
    try {
      const recorder = this.#createRecorder({
        label,
        onError: (error) => {
          if (clip) {
            clip.error = toError(error);
            this.#finish(clip);
          }
        },
        onBehind: () => {
          if (clip) {
            clip.isPartial = true;
          }
        },
      });
      clip = {
        recorder,
        startNs: firstNs,
        endNs,
        bytes,
        isFinished: false,
        isPartial: isCut || firstNs > startNs,
        giveUpAtMs: Date.now() + nsToMs(endNs - nowNs) + MAX_EXTRA_WAIT_MS,
        timer: setInterval(this.#check, CHECK_INTERVAL_MS),
        result: Promise.withResolvers<LiveClipResult>(),
      };
    } catch (error) {
      createError = toError(error);
    }
    if (!clip) {
      return { type: "failed", error: createError ?? new Error("The clip couldn't be started") };
    }

    // The state the clip starts with (latched topics, static transforms), at its start: with their
    // own times they would stretch it to when they were received
    const start = fromNanoSec(firstNs);
    const topics = new Set(this.#history.snapshot().map(({ topic }) => topic));
    const written = new Set(before.map(({ msg }) => msg));
    for (const msg of this.#history.backfill(start, topics)) {
      const raw = this.#rawOf(msg);
      if (!raw || written.has(msg)) {
        continue;
      }
      if (clip.bytes + raw.data.byteLength > MAX_CLIP_BYTES) {
        clip.isPartial = true;
        continue;
      }
      clip.bytes += raw.data.byteLength;
      clip.recorder.record(raw.channel, start, raw.data, msg.publishTime ?? msg.receiveTime);
    }
    for (const { msg, raw } of before.reverse()) {
      clip.recorder.record(
        raw.channel,
        msg.receiveTime,
        raw.data,
        msg.publishTime ?? msg.receiveTime,
      );
    }
    if (endNs <= nowNs) {
      this.#finish(clip);
    } else {
      this.#open = clip;
    }
    return await clip.result.promise;
  }

  #check = (): void => {
    const clip = this.#open;
    if (!clip) {
      return;
    }
    if (toNanoSec(this.#now()) >= clip.endNs || Date.now() >= clip.giveUpAtMs) {
      this.#finish();
    }
  };

  #finish(clip = this.#open): void {
    if (!clip || clip.isFinished) {
      return; // an error while its last data is written: what waits for that reports it
    }
    clip.isFinished = true;
    if (this.#open === clip) {
      this.#open = undefined;
    }
    clearInterval(clip.timer);
    const lastNs = max(clip.startNs, min(clip.endNs, toNanoSec(this.#now())));
    const kept = { startNs: clip.startNs, endNs: lastNs };
    this.#kept.push(kept);
    const fail = (error: Error) => {
      // Not kept after all: the same alert may try again
      this.#kept = this.#kept.filter((other) => other !== kept);
      clip.result.resolve({ type: "failed", error });
    };
    const isPartial = clip.isPartial || lastNs < clip.endNs;
    void clip.recorder.stop().then(
      () => {
        if (clip.error) {
          fail(clip.error);
          return;
        }
        const durationSec = Number(lastNs - clip.startNs) / 1e9;
        clip.result.resolve({ type: "kept", durationSec, isPartial });
      },
      (error: unknown) => {
        fail(toError(error));
      },
    );
  }
}

const secToNs = (sec: number): bigint => BigInt(Math.round(sec * 1000)) * (SEC / 1000n);
const nsToMs = (ns: bigint): number => Number(ns / 1_000_000n);
const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const max = (a: bigint, b: bigint): bigint => (a > b ? a : b);
