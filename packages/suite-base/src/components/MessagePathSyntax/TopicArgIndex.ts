// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { compare } from "@foxglove/rostime";

import {
  MessagePath,
  MessagePathTopicArg,
  ResolveTopicArg,
  topicArgMaxAge,
  topicArgsOf,
} from "@digitalis/message-path";
import { Immutable, MessageEvent, Time } from "@digitalis/suite";

/** One field of a topic over time, sorted by receive time once read */
type Column = {
  path: readonly (string | number)[];
  secs: number[];
  nsecs: number[];
  values: number[];
  sorted: boolean;
};

// Keeps segment boundaries and numbers apart: `["x.y"]`, `["x", "y"]` and `["0"]`, `[0]` differ
const keyOf = (arg: Immutable<MessagePathTopicArg>): string =>
  `${JSON.stringify([arg.topicName, ...arg.path])}`;

function readField(message: unknown, path: readonly (string | number)[]): number {
  let value = message;
  for (const part of path) {
    if (typeof value !== "object" || value == undefined) {
      return Number.NaN;
    }
    if (typeof part === "number") {
      const array = value as ArrayLike<unknown>;
      value = array[part < 0 ? array.length + part : part];
    } else {
      value = (value as Record<string, unknown>)[part];
    }
  }
  return typeof value === "number" || typeof value === "bigint" ? Number(value) : Number.NaN;
}

// Looked up for every message of a path
const maxAgeCache = new WeakMap<Immutable<MessagePath>, { maxAge: number | undefined }>();

function maxAgeOf(path: Immutable<MessagePath>): number | undefined {
  let cached = maxAgeCache.get(path);
  if (!cached) {
    cached = { maxAge: topicArgMaxAge(path) };
    maxAgeCache.set(path, cached);
  }
  return cached.maxAge;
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
   * later messages pair with, so memory stays flat. `keep`: the times of earlier messages the caller
   * keeps and may evaluate again (e.g. when a variable changes); only the values they pair with are
   * kept too, not everything since.
   */
  public addFrame(events: Immutable<MessageEvent[]>, keep: readonly Immutable<Time>[] = []): void {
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
    this.trimBefore(earliest, keep);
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
   * Drop values no longer needed for messages received at or after `time`, or by kept messages
   * received at the `keep` times
   */
  public trimBefore(time: Immutable<Time>, keep: readonly Immutable<Time>[] = []): void {
    for (const byField of this.#columns.values()) {
      for (const column of byField.values()) {
        this.#sort(column);
        // keep the last value before `time`: messages at `time` pair with it
        const drop = upperBound(column, time) - 1;
        if (drop <= 0) {
          continue;
        }
        const kept = new Set(keep.map((at) => upperBound(column, at) - 1));
        const stays = (_: number, i: number) => i >= drop || kept.has(i);
        column.secs = column.secs.filter(stays);
        column.nsecs = column.nsecs.filter(stays);
        column.values = column.values.filter(stays);
      }
    }
  }

  /** Resolves arguments of `path` for its message received at `time` */
  public resolverFor(path: Immutable<MessagePath>, time: Immutable<Time>): ResolveTopicArg {
    return this.resolverAt(time, this.isEmpty() ? undefined : maxAgeOf(path));
  }

  /** Resolves arguments for a message received at `time`, from values up to `maxAge` seconds old */
  public resolverAt(time: Immutable<Time>, maxAge?: number): ResolveTopicArg {
    return (arg) => {
      const column = this.#columns.get(arg.topicName)?.get(keyOf(arg));
      if (!column) {
        return undefined;
      }
      this.#sort(column);
      const index = upperBound(column, time) - 1;
      const value = column.values[index];
      if (value != undefined && maxAge != undefined) {
        // Whole nanoseconds, divided once: an age equal to the limit must not round past it
        const age =
          ((time.sec - column.secs[index]!) * 1e9 + time.nsec - column.nsecs[index]!) / 1e9;
        // Also true for a NaN limit (an unset variable)
        if (!(age <= maxAge)) {
          return undefined;
        }
      }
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
