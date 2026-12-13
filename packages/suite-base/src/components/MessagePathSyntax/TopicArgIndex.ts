// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";

import {
  MessagePath,
  MessagePathTopicArg,
  ResolveTopicArg,
  topicArgsOf,
} from "@digitalis/message-path";
import { Immutable, MessageEvent, Time } from "@digitalis/suite";

/** One field of a topic over time, sorted by receive time once read */
type Column = {
  path: readonly string[];
  secs: number[];
  nsecs: number[];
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

/** Index of the first value received after `time` in a sorted column */
function upperBound(column: Column, { sec, nsec }: Immutable<Time>): number {
  let low = 0;
  let high = column.secs.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const midSec = column.secs[mid]!;
    if (midSec < sec || (midSec === sec && column.nsecs[mid]! <= nsec)) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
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

  /** An index for the other topics' fields that `paths` read */
  public static forPaths(paths: Iterable<Immutable<MessagePath> | undefined>): TopicArgIndex {
    const index = new TopicArgIndex();
    index.setPaths(paths);
    return index;
  }

  /** Track the other topics' fields these paths read (see setArgs) */
  public setPaths(paths: Iterable<Immutable<MessagePath> | undefined>): Set<string> {
    return this.setArgs([...paths].flatMap((path) => (path ? topicArgsOf(path) : [])));
  }

  /** Whether any path reads another topic's fields */
  public isEmpty(): boolean {
    return this.#columns.size === 0;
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
      byField.set(key, column ?? { path: arg.path, secs: [], nsecs: [], values: [], sorted: true });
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

  /** Whether `arg`'s field is tracked (setArgs) */
  public tracks(arg: Immutable<MessagePathTopicArg>): boolean {
    return this.#columns.get(arg.topicName)?.has(keyOf(arg)) === true;
  }

  /** Add messages in any order (ranges are read from the playhead, then earlier windows) */
  public add(events: Immutable<MessageEvent[]>): void {
    for (const event of events) {
      const byField = this.#columns.get(event.topic);
      if (!byField) {
        continue;
      }
      const { sec, nsec } = event.receiveTime;
      for (const column of byField.values()) {
        const last = column.secs.length - 1;
        column.sorted &&=
          last < 0 ||
          sec > column.secs[last]! ||
          (sec === column.secs[last] && nsec >= column.nsecs[last]!);
        column.secs.push(sec);
        column.nsecs.push(nsec);
        column.values.push(readField(event.message, column.path));
      }
    }
  }

  /**
   * Add a frame of messages in receive order (live or playback), keeping only the values these and
   * later messages pair with, so memory stays flat. `keepFrom`: the time of an earlier message the
   * caller keeps and may evaluate again (e.g. when a variable changes); the one value it pairs with
   * is kept too, not everything since.
   */
  public addFrame(events: Immutable<MessageEvent[]>, keepFrom?: Time): void {
    if (this.isEmpty() || events.length === 0) {
      return;
    }
    this.add(events);
    let earliest = events[0]!.receiveTime;
    for (const { receiveTime } of events) {
      if (compare(receiveTime, earliest) < 0) {
        earliest = receiveTime;
      }
    }
    this.trimBefore(earliest, keepFrom);
  }

  /** Forget the values of `topic`, e.g. when its range is read again */
  public clear(topic: string): void {
    for (const column of this.#columns.get(topic)?.values() ?? []) {
      column.secs = [];
      column.nsecs = [];
      column.values = [];
      column.sorted = true;
    }
  }

  /**
   * Drop values no longer needed for messages received at or after `time`, or (`keep`) by a kept
   * message received then
   */
  public trimBefore(time: Immutable<Time>, keep?: Immutable<Time>): void {
    for (const byField of this.#columns.values()) {
      for (const column of byField.values()) {
        this.#sort(column);
        // keep the last value before `time`: messages at `time` pair with it
        const drop = upperBound(column, time) - 1;
        const kept = keep ? upperBound(column, keep) - 1 : -1;
        if (kept >= 0 && kept < drop) {
          // the kept message's value, then those from `time` on
          column.secs.splice(kept + 1, drop - kept - 1);
          column.nsecs.splice(kept + 1, drop - kept - 1);
          column.values.splice(kept + 1, drop - kept - 1);
          column.secs.splice(0, kept);
          column.nsecs.splice(0, kept);
          column.values.splice(0, kept);
        } else if (drop > 0) {
          column.secs.splice(0, drop);
          column.nsecs.splice(0, drop);
          column.values.splice(0, drop);
        }
      }
    }
  }

  /** Resolves arguments for a message received at `time` */
  public resolverAt(time: Immutable<Time>): ResolveTopicArg {
    return (arg) => {
      const column = this.#columns.get(arg.topicName)?.get(keyOf(arg));
      if (!column) {
        return undefined;
      }
      this.#sort(column);
      const value = column.values[upperBound(column, time) - 1];
      return value == undefined || Number.isNaN(value) ? undefined : value;
    };
  }

  #sort(column: Column): void {
    if (column.sorted) {
      return;
    }
    const { secs, nsecs, values } = column;
    // Stable: messages with the same receive time keep their order, the last one wins
    const order = secs
      .map((_, i) => i)
      .sort((a, b) => (secs[a] === secs[b] ? nsecs[a]! - nsecs[b]! : secs[a]! - secs[b]!));
    column.secs = order.map((i) => secs[i]!);
    column.nsecs = order.map((i) => nsecs[i]!);
    column.values = order.map((i) => values[i]!);
    column.sorted = true;
  }
}
