// SPDX-License-Identifier: MPL-2.0

import { Time, compare, toSec } from "@foxglove/rostime";
import * as _ from "lodash-es";

import { filterMap } from "@digitalis/den/collection";
import { defaultIsStaticTransformTopic } from "@digitalis/mcap-support/src/staticTransformTopic";
import { Immutable } from "@digitalis/suite";
import { MessageEvent, TopicSelection, TopicStats } from "@digitalis/suite-base/players/types";

import {
  GetBackfillMessagesArgs,
  IIterableSource,
  Initialization,
  IteratorResult,
  MessageIteratorArgs,
} from "../IIterableSource";
import type { CoverageSpan, TopicCoverageArgs } from "./topicCoverage";

/** The topics a file has messages of */
export function topicsWithMessages(init: Initialization): string[] {
  return filterMap(init.topics, ({ name }) =>
    init.topicStats.get(name)?.numMessages === 0 ? undefined : name,
  );
}

/** Whether static transforms are all a file holds, e.g. a small file that corrects a recording */
export function hasOnlyStaticTransforms(init: Initialization): boolean {
  const names = topicsWithMessages(init);
  return names.length > 0 && names.every(defaultIsStaticTransformTopic);
}

/**
 * One of several files opened together: leaves out the topics the user hid in it. With `pinTo` set,
 * all its messages are received at that time, whenever they were logged: a file of static
 * transforms then applies to the whole of the other files instead of stretching the timeline.
 */
export class FileTopicsSource implements IIterableSource<Uint8Array> {
  readonly #source: IIterableSource<Uint8Array>;
  readonly #hidden: ReadonlySet<string>;
  #pinnedTo: Time | undefined;

  /** Present when the wrapped source can grow (see IIterableSource.waitForUpdate) */
  public readonly waitForUpdate?: () => Promise<Initialization | undefined>;

  public constructor(source: IIterableSource<Uint8Array>, hidden: readonly string[] = []) {
    this.#source = source;
    this.#hidden = new Set(hidden);
    // Not mapped, like initialize(): see mapInit
    this.waitForUpdate = source.waitForUpdate?.bind(source);
  }

  public isPinned(): boolean {
    return this.#pinnedTo != undefined;
  }

  /** Returns whether this moved the messages */
  public pinTo(time: Time | undefined): boolean {
    const before = this.#pinnedTo;
    this.#pinnedTo = time;
    return before && time ? compare(before, time) !== 0 : before !== time;
  }

  /** The file's own Initialization: what `mapInit` turns into the one to show */
  public async initialize(): Promise<Initialization> {
    return await this.#source.initialize();
  }

  public mapInit(init: Initialization): Initialization {
    const pinnedTo = this.#pinnedTo;
    const isShown = ([topic]: [string, unknown]) => !this.#hidden.has(topic);
    // Without times: files often report only counts, and merged with those the times of this file
    // would pass for the times of all messages of the topic
    const pinStats = ([topic, stats]: [string, TopicStats]): [string, TopicStats] => [
      topic,
      pinnedTo ? { numMessages: stats.numMessages } : stats,
    ];
    return {
      ...init,
      ...(pinnedTo && { start: pinnedTo, end: pinnedTo }),
      topics: init.topics.filter(({ name }) => !this.#hidden.has(name)),
      topicStats: new Map([...init.topicStats].filter(isShown).map(pinStats)),
      publishersByTopic: new Map([...init.publishersByTopic].filter(isShown)),
      recordingFiles: init.recordingFiles?.map((file) => ({
        ...file,
        hiddenTopics: [...this.#hidden],
        ...(pinnedTo && { appliesFromStart: true }),
      })),
    };
  }

  public messageIterator(
    args: Immutable<MessageIteratorArgs>,
  ): AsyncIterableIterator<Readonly<IteratorResult<Uint8Array>>> {
    const topics = this.#shownOf(args.topics);
    return this.#pinnedTo
      ? this.#pinnedMessages({ ...args, topics }, this.#pinnedTo)
      : this.#source.messageIterator({ ...args, topics });
  }

  async *#pinnedMessages(
    { topics, ...args }: Immutable<MessageIteratorArgs>,
    pinnedTo: Time,
  ): AsyncIterableIterator<Readonly<IteratorResult<Uint8Array>>> {
    if (
      topics.size === 0 ||
      (args.start && compare(pinnedTo, args.start) < 0) ||
      (args.end && compare(pinnedTo, args.end) > 0)
    ) {
      return;
    }
    const messages = this.#source.messageIterator({
      abort: args.abort,
      consumptionType: args.consumptionType,
      topics,
    });
    for await (const result of messages) {
      if (result.type === "message-event") {
        yield { type: "message-event", msgEvent: pinEvent(result.msgEvent, pinnedTo) };
      } else if (result.type === "alert") {
        yield result;
      }
    }
  }

  public async getBackfillMessages(
    args: Immutable<GetBackfillMessagesArgs>,
  ): Promise<MessageEvent<Uint8Array>[]> {
    const topics = this.#shownOf(args.topics);
    const pinnedTo = this.#pinnedTo;
    if (topics.size === 0 || (pinnedTo && compare(args.time, pinnedTo) < 0)) {
      return [];
    }
    const messages = await this.#source.getBackfillMessages({
      ...args,
      topics,
      time: (pinnedTo && this.#source.getEnd?.()) ?? args.time,
    });
    return pinnedTo ? messages.map((event) => pinEvent(event, pinnedTo)) : messages;
  }

  public async getTopicCoverage(args: TopicCoverageArgs): Promise<CoverageSpan[] | undefined> {
    if (this.#hidden.has(args.topic)) {
      return [];
    }
    const spans = await this.#source.getTopicCoverage?.(args);
    if (!spans || spans.length === 0 || !this.#pinnedTo) {
      return spans;
    }
    const time = toSec(this.#pinnedTo);
    return [{ start: time, end: time, count: _.sumBy(spans, ({ count }) => count) }];
  }

  public getStart = (): Time | undefined => this.#pinnedTo ?? this.#source.getStart?.();

  public getEnd = (): Time | undefined => this.#pinnedTo ?? this.#source.getEnd?.();

  public async terminate(): Promise<void> {
    await this.#source.terminate?.();
  }

  public async prewarm(): Promise<void> {
    await this.#source.prewarm?.();
  }

  public prefetchStart(): void {
    this.#source.prefetchStart?.();
  }

  #shownOf(topics: Immutable<TopicSelection>): Immutable<TopicSelection> {
    return this.#hidden.size === 0
      ? topics
      : new Map([...topics].filter(([topic]) => !this.#hidden.has(topic)));
  }
}

function pinEvent(event: MessageEvent<Uint8Array>, time: Time): MessageEvent<Uint8Array> {
  return { ...event, receiveTime: time, recordedTime: event.receiveTime };
}
