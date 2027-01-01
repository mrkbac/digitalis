// SPDX-License-Identifier: MPL-2.0

import { Immutable, MessageEvent } from "@digitalis/suite";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline/types";
import {
  isPreviewFrame,
  VIDEO_SCHEMAS,
} from "@digitalis/suite-base/components/PlaybackControls/scrubPreview";

type Messages = readonly Immutable<MessageEvent>[];

/** Tells when a recording's messages for a panel that goes on are there. */
export class ResumeWait {
  readonly #seekTime: number | undefined;
  readonly #seen: Map<string, Messages>;
  readonly #missingTopics: Set<string>;
  readonly #generation: number;
  readonly #waitingVideos: Set<string>;
  /** What came of each video since its keyframe: the first may start before the last does */
  readonly #videos = new Map<string, Immutable<MessageEvent>[]>();

  /**
   * `before`: the pipeline before it was told the subscriptions. `topics`: those to wait for.
   * `generation`: of the subscriptions that hold them. `waitingVideos`: those that only go on with
   * their next keyframe, as another panel already has the last frame.
   */
  public constructor({
    before,
    topics,
    generation,
    waitingVideos,
  }: {
    before: MessagePipelineContext;
    topics: Iterable<string>;
    generation: number;
    waitingVideos: Iterable<string>;
  }) {
    this.#seekTime = before.playerState.activeData?.lastSeekTime;
    this.#seen = new Map(before.messageEventsBySubscriberId);
    this.#missingTopics = new Set(topics);
    this.#generation = generation;
    this.#waitingVideos = new Set(waitingVideos);
  }

  /** The panel's topics changed: don't wait for the others any longer */
  public keepTopics(topics: ReadonlySet<string>): void {
    for (const waiting of [this.#missingTopics, this.#waitingVideos]) {
      for (const topic of waiting) {
        if (!topics.has(topic)) {
          waiting.delete(topic);
        }
      }
    }
  }

  /** Takes note of a pipeline state. Returns whether the panel has all it needs to go on. */
  public add(
    { playerState, messageEventsBySubscriberId }: MessagePipelineContext,
    subscriberIds: Iterable<string>,
  ): boolean {
    const { activeData } = playerState;
    if (activeData?.lastSeekTime !== this.#seekTime) {
      // The seek brought everything
      this.#videos.clear();
      return true;
    }
    for (const id of subscriberIds) {
      const messages = messageEventsBySubscriberId.get(id);
      if (messages && messages !== this.#seen.get(id)) {
        this.#seen.set(id, messages);
        for (const message of messages) {
          this.#missingTopics.delete(message.topic);
          this.#addVideoFrame(message);
        }
      }
    }
    // The player loaded the topics, also those without a message so far
    const isLoaded = (activeData?.subscriptionGeneration ?? -1) >= this.#generation;
    return (isLoaded || this.#missingTopics.size === 0) && this.#waitingVideos.size === 0;
  }

  /** The videos' frames since their last keyframe */
  public videoFrames(): Immutable<MessageEvent>[] {
    return [...this.#videos.values()].flat();
  }

  #addVideoFrame(message: Immutable<MessageEvent>): void {
    if (!VIDEO_SCHEMAS.has(message.schemaName)) {
      return;
    }
    const frames = this.#videos.get(message.topic);
    if (frames?.includes(message) === true) {
      return; // for another subscriber of the panel
    }
    if (isPreviewFrame(message)) {
      this.#videos.set(message.topic, [message]);
      this.#waitingVideos.delete(message.topic);
    } else {
      frames?.push(message);
    }
  }
}
