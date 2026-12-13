// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useEffect, useMemo, useState } from "react";

import { useShallowMemo } from "@digitalis/hooks";
import { MessagePath, parseMessagePath, topicArgsOf } from "@digitalis/message-path";
import { Immutable, SubscribeMessageRangeArgs } from "@digitalis/suite";

import { TopicArgIndex } from "./TopicArgIndex";

type SubscribeRange = (args: {
  topic: string;
  onNewRangeIterator: SubscribeMessageRangeArgs["onNewRangeIterator"];
}) => () => void;

/**
 * Reads the topics whose fields paths use as modifier arguments (`/b` in `/a.data.@sub(/b.data)`)
 * over the whole recording, for panels that read ranges. A panel reads a path's own topic once
 * `isRead(path)`, and again whenever `onRead` reports a newly read topic.
 */
export class TopicArgRanges {
  public readonly index = new TopicArgIndex();
  readonly #subscribe: SubscribeRange;
  readonly #onRead: () => void;
  readonly #read = new Set<string>();
  /** How often each topic was read to the end */
  readonly #readCounts = new Map<string, number>();
  readonly #cancels = new Map<string, () => void>();

  public constructor(subscribe: SubscribeRange, onRead: () => void) {
    this.#subscribe = subscribe;
    this.#onRead = onRead;
  }

  /** Read the other topics these paths use, again for topics with new fields */
  public setPaths(paths: readonly (Immutable<MessagePath> | undefined)[]): void {
    const newFields = this.index.setPaths(paths);
    const topics = new Set(this.index.topics());
    for (const [topic, cancel] of this.#cancels) {
      if (!topics.has(topic) || newFields.has(topic)) {
        cancel();
        this.#cancels.delete(topic);
        this.#read.delete(topic);
      }
    }
    for (const topic of topics) {
      if (!this.#cancels.has(topic)) {
        this.#start(topic);
      }
    }
  }

  /**
   * Whether the other topics `path` reads are read to the end for its fields. A field not tracked
   * yet (a path added this render, before setPaths) is not read either.
   */
  public isRead(path: Immutable<MessagePath> | undefined): boolean {
    return (
      path == undefined ||
      topicArgsOf(path).every((arg) => this.index.tracks(arg) && this.#read.has(arg.topicName))
    );
  }

  /** Changes whenever one of the other topics `path` reads is read again */
  public readVersion(path: Immutable<MessagePath> | undefined): string {
    return path
      ? topicArgsOf(path)
          .map(({ topicName }) => this.#readCounts.get(topicName) ?? 0)
          .join()
      : "";
  }

  public dispose(): void {
    for (const cancel of this.#cancels.values()) {
      cancel();
    }
    this.#cancels.clear();
  }

  #start(topic: string): void {
    let cancelled = false;
    const cancel = this.#subscribe({
      topic,
      onNewRangeIterator: async (batches) => {
        // A new iterator replaces the topic's data (e.g. an edited user script)
        this.#read.delete(topic);
        this.index.clear(topic);
        for await (const batch of batches) {
          if (cancelled) {
            return;
          }
          this.index.add(batch);
        }
        if (!cancelled) {
          this.#read.add(topic);
          this.#readCounts.set(topic, (this.#readCounts.get(topic) ?? 0) + 1);
          this.#onRead();
        }
      },
    });
    this.#cancels.set(topic, () => {
      cancelled = true;
      cancel();
    });
  }
}

/**
 * The other topics' values `paths` read, over the whole recording. `version` changes whenever a
 * topic is read to the end: read the paths that use it (again) then.
 */
export function useTopicArgRanges(
  paths: readonly string[],
  subscribe: SubscribeRange,
): { ranges: TopicArgRanges; version: number } {
  const [version, setVersion] = useState(0);
  const ranges = useMemo(
    () =>
      new TopicArgRanges(subscribe, () => {
        setVersion((n) => n + 1);
      }),
    [subscribe],
  );
  useEffect(
    () => () => {
      ranges.dispose();
    },
    [ranges],
  );
  const memoPaths = useShallowMemo(paths);
  useEffect(() => {
    ranges.setPaths(memoPaths.map((path) => parseMessagePath(path)));
  }, [memoPaths, ranges]);
  return { ranges, version };
}
