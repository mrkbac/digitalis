// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { MessagePathTopicArg, ResolveTopicArg } from "@digitalis/message-path";
import { Immutable, MessageEvent, Time } from "@digitalis/suite";
import { upperBound } from "@digitalis/suite-base/util/sortedSearch";

/** One field of a topic over time, sorted by receive time once read */
type Column = {
  path: readonly string[];
  times: number[];
  values: number[];
  sorted: boolean;
};

const keyOf = (arg: Immutable<MessagePathTopicArg>) => [arg.topicName, ...arg.path].join(".");

function readField(message: unknown, path: readonly string[]): number {
  let value = message;
  for (const name of path) {
    if (typeof value !== "object" || value == undefined) {
      return Number.NaN;
    }
    value = (value as Record<string, unknown>)[name];
  }
  return typeof value === "number" || typeof value === "bigint" ? Number(value) : Number.NaN;
}

/**
 * Values of other topics' fields used as modifier arguments, e.g. `/b.data` in
 * `/a.data.@sub(/b.data)`. Topics are rarely in sync, so a message is paired with the value from
 * the other topic's message received last at or before it (the custom x-axis pairs rows the same
 * way). Before that topic's first message there is no value and the item is dropped.
 */
export class TopicArgIndex {
  /** Columns by topic, then by field */
  #columns = new Map<string, Map<string, Column>>();
  /** Times are kept relative to this, in seconds, so doubles keep nanoseconds for months */
  #baseSec: number | undefined;

  #seconds(time: Immutable<Time>): number {
    this.#baseSec ??= time.sec;
    return time.sec - this.#baseSec + time.nsec * 1e-9;
  }

  /**
   * Track exactly these fields, keeping the values of fields tracked already. Returns the topics
   * with new fields: read them again to fill those in.
   */
  public setArgs(args: readonly Immutable<MessagePathTopicArg>[]): Set<string> {
    const next = new Map<string, Map<string, Column>>();
    const added = new Set<string>();
    for (const arg of args) {
      const byField = next.get(arg.topicName) ?? new Map<string, Column>();
      const key = keyOf(arg);
      const column = this.#columns.get(arg.topicName)?.get(key);
      if (!column) {
        added.add(arg.topicName);
      }
      byField.set(key, column ?? { path: arg.path, times: [], values: [], sorted: true });
      next.set(arg.topicName, byField);
    }
    this.#columns = next;
    return added;
  }

  public topics(): string[] {
    return [...this.#columns.keys()];
  }

  public has(topic: string): boolean {
    return this.#columns.has(topic);
  }

  /** Add messages in any order (ranges are read from the playhead, then earlier windows) */
  public add(events: Immutable<MessageEvent[]>): void {
    for (const event of events) {
      const byField = this.#columns.get(event.topic);
      if (!byField) {
        continue;
      }
      const time = this.#seconds(event.receiveTime);
      for (const column of byField.values()) {
        const last = column.times.at(-1);
        column.sorted &&= last == undefined || time >= last;
        column.times.push(time);
        column.values.push(readField(event.message, column.path));
      }
    }
  }

  /** Forget the values of `topic`, e.g. when its range is read again */
  public clear(topic: string): void {
    for (const column of this.#columns.get(topic)?.values() ?? []) {
      column.times = [];
      column.values = [];
      column.sorted = true;
    }
  }

  /** Drop values no longer needed for messages received at or after `time` */
  public trimBefore(time: Immutable<Time>): void {
    const limit = this.#seconds(time);
    for (const byField of this.#columns.values()) {
      for (const column of byField.values()) {
        this.#sort(column);
        // keep the last value before `limit`: messages at `limit` pair with it
        const drop = upperBound(column.times, 0, column.times.length, limit) - 1;
        if (drop > 0) {
          column.times.splice(0, drop);
          column.values.splice(0, drop);
        }
      }
    }
  }

  /** Resolves arguments for a message received at `time` */
  public resolverAt(time: Immutable<Time>): ResolveTopicArg {
    const at = this.#seconds(time);
    return (arg) => {
      const column = this.#columns.get(arg.topicName)?.get(keyOf(arg));
      if (!column) {
        return undefined;
      }
      this.#sort(column);
      const index = upperBound(column.times, 0, column.times.length, at) - 1;
      const value = index >= 0 ? column.values[index] : undefined;
      return value == undefined || Number.isNaN(value) ? undefined : value;
    };
  }

  #sort(column: Column): void {
    if (column.sorted) {
      return;
    }
    // Stable: messages with the same receive time keep their order, the last one wins
    const order = column.times.map((_, i) => i).sort((a, b) => column.times[a]! - column.times[b]!);
    column.times = order.map((i) => column.times[i]!);
    column.values = order.map((i) => column.values[i]!);
    column.sorted = true;
  }
}
