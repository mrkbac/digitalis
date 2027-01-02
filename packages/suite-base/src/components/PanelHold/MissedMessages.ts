// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";

import { Immutable, MessageEvent } from "@digitalis/suite";
import { PlayerState, SubscribePayload } from "@digitalis/suite-base/players/types";

/** Kept per held panel. Past it the oldest messages go, except the last one of each topic. */
const MAX_BYTES = 64 * 1024 * 1024;
/** What a message takes beside its data */
const MESSAGE_OVERHEAD_BYTES = 200;

const sizeOf = (message: Immutable<MessageEvent>) => message.sizeInBytes + MESSAGE_OVERHEAD_BYTES;

/** What a live source sent on a panel's topics while the panel was held. */
export class MissedMessages {
  readonly #maxBytes: number;
  #messages: Immutable<MessageEvent>[] = [];
  /** Topics of which the panel only ever shows the latest message */
  readonly #latestSampled = new Map<string, Immutable<MessageEvent>>();
  #bytes = 0;
  #lastFrame: readonly Immutable<MessageEvent>[] | undefined;
  #lastSeekTime: number | undefined;

  /** Starts after the frame in `playerState`, which the panel has */
  public constructor(playerState: Immutable<PlayerState>, maxBytes = MAX_BYTES) {
    this.#maxBytes = maxBytes;
    this.#lastFrame = playerState.activeData?.messages;
    this.#lastSeekTime = playerState.activeData?.lastSeekTime;
  }

  public add(
    { activeData }: Immutable<PlayerState>,
    subscriptions: Immutable<SubscribePayload[]>,
  ): void {
    if (!activeData || activeData.messages === this.#lastFrame) {
      return;
    }
    this.#lastFrame = activeData.messages;
    if (activeData.lastSeekTime !== this.#lastSeekTime) {
      // Seeked in the live history: what came before belongs to another moment
      this.#lastSeekTime = activeData.lastSeekTime;
      this.#clear();
    }
    const isSampled = new Map<string, boolean>();
    for (const { topic, samplingRequest } of subscriptions) {
      isSampled.set(
        topic,
        isSampled.get(topic) !== false && samplingRequest?.mode === "latest-per-render-tick",
      );
    }
    for (const message of activeData.messages) {
      const sampled = isSampled.get(message.topic);
      if (sampled === true) {
        this.#latestSampled.set(message.topic, message);
      } else if (sampled === false) {
        this.#messages.push(message);
        this.#bytes += sizeOf(message);
      }
    }
    if (this.#bytes > this.#maxBytes) {
      this.#dropOldest();
    }
  }

  /** All of them, oldest first */
  public take(): Immutable<MessageEvent>[] {
    const messages =
      this.#latestSampled.size > 0
        ? [...this.#messages, ...this.#latestSampled.values()].sort((a, b) =>
            compare(a.receiveTime, b.receiveTime),
          )
        : this.#messages;
    this.#clear();
    return messages;
  }

  #clear(): void {
    this.#messages = [];
    this.#latestSampled.clear();
    this.#bytes = 0;
  }

  #dropOldest(): void {
    const last = new Set(new Map(this.#messages.map((msg) => [msg.topic, msg])).values());
    // Some room, so that this doesn't run for every frame
    const target = this.#maxBytes * 0.75;
    this.#messages = this.#messages.filter((message) => {
      if (this.#bytes <= target || last.has(message)) {
        return true;
      }
      this.#bytes -= sizeOf(message);
      return false;
    });
  }
}
