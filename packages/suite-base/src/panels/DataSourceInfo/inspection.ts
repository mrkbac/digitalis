// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time, fromNanoSec, toNanoSec } from "@foxglove/rostime";

import { messageDelay, STAMP_FIELDS } from "@digitalis/message-path";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { IteratorResult } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { MessageEvent, Topic } from "@digitalis/suite-base/players/types";

import { loadScan, saveScan } from "./scanCache";

export const BUCKET_COUNT = 48;

export type TopicInspection = {
  count: number;
  bytes: number;
  estimatedBytes: boolean;
  buckets: number[];
  first?: Time;
  last?: Time;
  timing?: {
    minimumHz?: number;
    maximumHz?: number;
    medianHz?: number;
    /** Median of the positive intervals (not 1 / medianHz, which differs for even counts) */
    medianIntervalNs?: number;
    medianEstimated: boolean;
    jitterNs: number;
    duplicateTimestamps: number;
  };
  /** From the messages' stamps; undefined when the scan didn't read them */
  delays?: DelayStats;
  /** The longest intervals between consecutive messages, longest first */
  largestIntervals: Interval[];
};

/** How long after their own stamps messages were received, in seconds */
export type DelaySummary = {
  /** Messages with a delay; the others have no stamp or one from another clock */
  count: number;
  /** Messages whose stamp can't come from the receiver's clock, see MAX_DELAY_SEC */
  otherClock: number;
  /** For many messages, the median of a sample */
  median?: number;
};

export type DelayStats = {
  all: DelaySummary;
  /** The last RECENT_DELAYS messages, with or without a stamp */
  recent: DelaySummary;
  max?: number;
};

/** A stamp further off than this comes from another clock or older data, not from a slow network */
export const MAX_DELAY_SEC = 3600;
const RECENT_DELAYS = 50;

export type Interval = { start: Time; nanoseconds: bigint };

export const LARGEST_INTERVAL_COUNT = 5;

export function bucketTime(start: Time, end: Time, index: number): Time {
  const startNs = toNanoSec(start);
  return fromNanoSec(startNs + ((toNanoSec(end) - startNs) * BigInt(index)) / BigInt(BUCKET_COUNT));
}

const INTERVAL_SAMPLE_SIZE = 8192;

/** Incremental per-topic accumulator, shared by recording scans and live subscriptions. */
export type InspectionState = {
  result: TopicInspection;
  previousNs?: bigint;
  intervals: number;
  positiveIntervals: number;
  duplicates: number;
  /** Receive times that went backwards; their interval is skipped. */
  reversals: number;
  mean: number;
  m2: number;
  minimum: number;
  maximum: number;
  sample: number[];
  /** Set once a message came with its content */
  delays?: {
    messages: number;
    count: number;
    otherClock: number;
    max: number;
    sample: number[];
    /** Ring of the last RECENT_DELAYS messages: a delay in seconds or why there is none */
    recent: (number | "unstamped" | "otherClock")[];
  };
};

export function createInspectionState(): InspectionState {
  return {
    result: {
      count: 0,
      bytes: 0,
      estimatedBytes: false,
      buckets: Array<number>(BUCKET_COUNT).fill(0),
      largestIntervals: [],
    },
    intervals: 0,
    positiveIntervals: 0,
    duplicates: 0,
    reversals: 0,
    mean: 0,
    m2: 0,
    minimum: Infinity,
    maximum: 0,
    sample: [],
  };
}

/** Reservoir sampling keeps median memory bounded independently of recording length. */
function addToSample(sample: number[], value: number, count: number): void {
  if (sample.length < INTERVAL_SAMPLE_SIZE) {
    sample.push(value);
    return;
  }
  const index = Math.floor(Math.random() * count);
  if (index < INTERVAL_SAMPLE_SIZE) {
    sample[index] = value;
  }
}

function medianOf(values: readonly number[]): number | undefined {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 || sorted.length === 0
    ? sorted[middle]
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function updateDelays(state: InspectionState, message: unknown, receiveTime: Time): void {
  const delays = (state.delays ??= {
    messages: 0,
    count: 0,
    otherClock: 0,
    max: -Infinity,
    sample: [],
    recent: [],
  });
  const delay = messageDelay(message, receiveTime);
  const result =
    delay.kind !== "delay"
      ? delay.kind
      : Math.abs(delay.seconds) > MAX_DELAY_SEC
        ? "otherClock"
        : delay.seconds;
  delays.recent[delays.messages++ % RECENT_DELAYS] = result;
  if (result === "otherClock") {
    delays.otherClock++;
  } else if (typeof result === "number") {
    delays.count++;
    delays.max = Math.max(delays.max, result);
    addToSample(delays.sample, result, delays.count);
  }
}

function finishDelays({ delays }: InspectionState): DelayStats | undefined {
  if (!delays) {
    return undefined;
  }
  const { count, otherClock, sample, recent, max } = delays;
  const recentDelays = recent.filter((delay) => typeof delay === "number");
  return {
    all: { count, otherClock, median: medianOf(sample) },
    recent: {
      count: recentDelays.length,
      otherClock: recent.filter((delay) => delay === "otherClock").length,
      median: medianOf(recentDelays),
    },
    max: count > 0 ? max : undefined,
  };
}

/** Adds one message, preferring the exact serialized size over the decoded estimate. */
export function updateInspection(
  state: InspectionState,
  {
    receiveTime,
    sizeInBytes,
    serializedSizeInBytes,
    message,
    recordedTime,
  }: Pick<
    MessageEvent,
    "receiveTime" | "sizeInBytes" | "serializedSizeInBytes" | "recordedTime"
  > & {
    message?: unknown;
  },
): void {
  const { result } = state;
  const timeNs = toNanoSec(receiveTime);
  result.count++;
  result.bytes += serializedSizeInBytes ?? sizeInBytes;
  result.estimatedBytes ||= serializedSizeInBytes == undefined;
  result.first ??= receiveTime;
  result.last = receiveTime;
  if (message != undefined) {
    updateDelays(state, message, recordedTime ?? receiveTime);
  }
  const previousNs = state.previousNs;
  state.previousNs = timeNs;
  if (previousNs == undefined) {
    return;
  }
  if (timeNs < previousNs) {
    state.reversals++;
    return;
  }
  const interval = timeNs - previousNs;
  const largest = result.largestIntervals;
  if (
    largest.length < LARGEST_INTERVAL_COUNT ||
    interval > largest[LARGEST_INTERVAL_COUNT - 1]!.nanoseconds
  ) {
    // Rare after the first few messages: most intervals are shorter than the shortest kept one.
    let index = Math.min(largest.length, LARGEST_INTERVAL_COUNT - 1);
    while (index > 0 && largest[index - 1]!.nanoseconds < interval) {
      index--;
    }
    largest.splice(index, 0, { start: fromNanoSec(previousNs), nanoseconds: interval });
    largest.length = Math.min(largest.length, LARGEST_INTERVAL_COUNT);
  }
  const ns = Number(interval);
  state.intervals++;
  const delta = ns - state.mean;
  state.mean += delta / state.intervals;
  state.m2 += delta * (ns - state.mean);
  if (interval === 0n) {
    state.duplicates++;
    return;
  }
  state.minimum = Math.min(state.minimum, ns);
  state.maximum = Math.max(state.maximum, ns);
  state.positiveIntervals++;
  addToSample(state.sample, ns, state.positiveIntervals);
}

/** Snapshot with timing statistics; the state stays usable for further updates. */
export function finishInspection(state: InspectionState): TopicInspection {
  const delays = finishDelays(state);
  if (state.intervals === 0) {
    return {
      ...state.result,
      largestIntervals: [...state.result.largestIntervals],
      timing: undefined,
      delays,
    };
  }
  // Calculate median of instantaneous Hz, including the arithmetic middle pair.
  const rates = state.sample.map((ns) => 1e9 / ns).sort((a, b) => a - b);
  const middle = Math.floor(rates.length / 2);
  const medianHz =
    rates.length === 0
      ? undefined
      : rates.length % 2 === 0
        ? (rates[middle - 1]! + rates[middle]!) / 2
        : rates[middle];
  const intervals = state.sample.toSorted((a, b) => a - b);
  const medianIntervalNs =
    intervals.length === 0
      ? undefined
      : intervals.length % 2 === 0
        ? (intervals[middle - 1]! + intervals[middle]!) / 2
        : intervals[middle];
  return {
    ...state.result,
    delays,
    largestIntervals: [...state.result.largestIntervals],
    timing: {
      minimumHz: state.positiveIntervals > 0 ? 1e9 / state.maximum : undefined,
      maximumHz: state.positiveIntervals > 0 ? 1e9 / state.minimum : undefined,
      medianHz,
      medianIntervalNs,
      medianEstimated: state.positiveIntervals > INTERVAL_SAMPLE_SIZE,
      jitterNs: Math.sqrt(Math.max(0, state.m2 / state.intervals)),
      duplicateTimestamps: state.duplicates,
    },
  };
}

/** One source pass; retain aggregates and a bounded sample of positive intervals per topic. */
export async function inspectTopics(
  iterator: AsyncIterableIterator<Readonly<IteratorResult>>,
  names: readonly string[],
  start: Time,
  end: Time,
  signal: AbortSignal,
  onProgress: (count: number) => void,
): Promise<Map<string, TopicInspection>> {
  const states = new Map(names.map((name) => [name, createInspectionState()]));
  const startNs = toNanoSec(start);
  const durationNs = toNanoSec(end) - startNs;
  let processed = 0;
  // By time, not count: one message may cost a lazy payload build, so counts don't bound blocking.
  let yieldAt = performance.now() + 50;
  for await (const item of iterator) {
    signal.throwIfAborted();
    if (item.type === "alert") {
      throw new Error(item.alert.message);
    }
    if (item.type !== "message-event") {
      continue;
    }
    const { topic, receiveTime } = item.msgEvent;
    const state = states.get(topic);
    const timeNs = toNanoSec(receiveTime);
    if (state == undefined || timeNs < startNs || timeNs > startNs + durationNs) {
      continue;
    }
    updateInspection(state, item.msgEvent);
    if (state.reversals > 0) {
      throw new Error("Messages arrived out of time order; interval statistics are unavailable.");
    }
    const bucket =
      durationNs > 0n ? Number(((timeNs - startNs) * BigInt(BUCKET_COUNT)) / durationNs) : 0;
    state.result.buckets[Math.min(BUCKET_COUNT - 1, bucket)]!++;
    processed++;
    if (performance.now() >= yieldAt) {
      onProgress(processed);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      yieldAt = performance.now() + 50;
    }
  }
  signal.throwIfAborted();
  return new Map([...states].map(([name, state]) => [name, finishInspection(state)]));
}

export async function inspectTopic(
  iterator: AsyncIterableIterator<Readonly<IteratorResult>>,
  start: Time,
  end: Time,
  signal: AbortSignal,
  onProgress: (count: number) => void,
): Promise<TopicInspection> {
  // Legacy single-topic callers do not pass a topic name.
  async function* singleTopic() {
    for await (const item of iterator) {
      yield item.type === "message-event"
        ? { ...item, msgEvent: { ...item.msgEvent, topic: "" } }
        : item;
    }
  }
  return (await inspectTopics(singleTopic(), [""], start, end, signal, onProgress)).get("")!;
}

export function aggregateBuckets(inspections: Iterable<TopicInspection>): number[] {
  const buckets = Array<number>(BUCKET_COUNT).fill(0);
  for (const inspection of inspections) {
    for (const [index, count] of inspection.buckets.entries()) {
      buckets[index]! += count;
    }
  }
  return buckets;
}

type ScanOptions = {
  pipeline: Pick<MessagePipelineContext, "getBatchIterator" | "getInspectionIterator">;
  topics: readonly Topic[];
  names: readonly string[];
  start: Time;
  end: Time;
  signal: AbortSignal;
  onProgress: (count: number) => void;
  onResult: (results: ReadonlyMap<string, TopicInspection>) => void;
  /** Also decode the messages for their stamps, to measure delays */
  withDelay?: boolean;
};

/**
 * Inspects `names` (display names, resolving aliases) over [start, end], preferring the shared
 * undecoded iterator and falling back to one decoded iterator per topic.
 *
 * With `cacheKey` (see scanCacheKey), topics stored by an earlier scan of the same recording are
 * reported without scanning (unless `reuseCached` is false), and new results are stored.
 */
export async function inspectSourceTopics(
  options: ScanOptions & { cacheKey?: string; reuseCached?: boolean },
): Promise<void> {
  const { cacheKey, reuseCached = true, names, onResult } = options;
  if (cacheKey == undefined) {
    await scanSourceTopics(options);
    return;
  }
  const stored = reuseCached ? (await loadScan(cacheKey))?.inspections : undefined;
  options.signal.throwIfAborted();
  const found = new Map(
    names.flatMap((name) => {
      const inspection = stored?.get(name);
      return inspection && (options.withDelay !== true || inspection.delays)
        ? [[name, inspection] as const]
        : [];
    }),
  );
  if (found.size > 0) {
    onResult(found);
  }
  const pending = names.filter((name) => !found.has(name));
  if (pending.length === 0) {
    return;
  }
  await scanSourceTopics({
    ...options,
    names: pending,
    onResult: (results) => {
      onResult(results);
      // Each finished part, so a cancelled scan keeps what it completed
      void saveScan(cacheKey, results);
    },
  });
}

async function scanSourceTopics(options: ScanOptions): Promise<void> {
  const { pipeline, topics, names, start, end, signal, onProgress, onResult } = options;
  const sourceName = (name: string) =>
    topics.find((topic) => topic.name === name)?.aliasedFromName ?? name;
  const sourceNames = [...new Set(names.map(sourceName))];
  const shared = pipeline.getInspectionIterator?.(sourceNames, {
    start,
    end,
    ...(options.withDelay === true && { fields: STAMP_FIELDS }),
  });
  if (shared) {
    const results = await inspectTopics(shared, sourceNames, start, end, signal, onProgress);
    onResult(new Map(names.map((name) => [name, results.get(sourceName(name))!])));
    return;
  }
  // Virtual topics and third-party players may only provide decoded single-topic iterators.
  for (const name of names) {
    signal.throwIfAborted();
    const iterator = pipeline.getBatchIterator(sourceName(name), { start, end });
    if (!iterator) {
      throw new Error("This source does not support recording inspection.");
    }
    onResult(new Map([[name, await inspectTopic(iterator, start, end, signal, onProgress)]]));
  }
}
