// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { compare, add as addTime } from "@foxglove/rostime";

import { Time } from "@digitalis/suite";

import type { IMessageCursor, IteratorResult } from "./IIterableSource";

const TIME_ZERO = Object.freeze({ sec: 0, nsec: 0 });

/**
 * Where a batch without a duration ends. Its receiver handles it in one go, so these keep that
 * short, and messages read already don't wait long for ones that are slow to read.
 */
const MAX_BATCH_RESULTS = 512;
const MAX_BATCH_BYTES = 1024 * 1024;
const MAX_BATCH_READ_MS = 16;

type ReadResult<MessageType> = globalThis.IteratorResult<Readonly<IteratorResult<MessageType>>>;

/// IteratorCursor implements a IMessageCursor interface on top of an AsyncIterable
class IteratorCursor<MessageType = unknown> implements IMessageCursor<MessageType> {
  #iter: AsyncIterableIterator<Readonly<IteratorResult<MessageType>>>;
  /**
   * A read whose outcome no caller got yet; the next call starts with it. Either a batch ended while
   * it was pending or because it failed, or readUntil() found its result to be past the end time.
   */
  #keptRead?: Promise<ReadResult<MessageType>>;
  #abort?: AbortSignal;

  public constructor(
    iterator: AsyncIterableIterator<Readonly<IteratorResult<MessageType>>>,
    abort?: AbortSignal,
  ) {
    this.#iter = iterator;
    this.#abort = abort;
  }

  async #read(): Promise<ReadResult<MessageType>> {
    const read = this.#keptRead ?? this.#iter.next();
    this.#keptRead = undefined;
    return await read;
  }

  async #next(): Promise<IteratorResult<MessageType> | undefined> {
    if (this.#abort?.aborted === true) {
      return undefined;
    }

    const result = await this.#read();
    return result.value;
  }

  public async nextBatch(durationMs?: number): Promise<IteratorResult<MessageType>[] | undefined> {
    if (durationMs == undefined) {
      return await this.#nextHistoryBatch();
    }
    const firstResult = await this.#next();
    if (!firstResult) {
      return undefined;
    }

    if (firstResult.type === "alert") {
      return [firstResult];
    }

    const results: IteratorResult<MessageType>[] = [firstResult];

    let cutoffTime: Time = TIME_ZERO;
    switch (firstResult.type) {
      case "stamp":
        cutoffTime = addTime(firstResult.stamp, { sec: 0, nsec: durationMs * 1e6 });
        break;
      case "message-event":
        cutoffTime = addTime(firstResult.msgEvent.receiveTime, { sec: 0, nsec: durationMs * 1e6 });
        break;
    }

    for (;;) {
      const result = await this.#next();
      if (!result) {
        return results;
      }

      results.push(result);

      if (result.type === "alert") {
        break;
      }
      if (result.type === "stamp" && compare(result.stamp, cutoffTime) > 0) {
        break;
      }
      if (result.type === "message-event" && compare(result.msgEvent.receiveTime, cutoffTime) > 0) {
        break;
      }
    }
    return results;
  }

  async #nextHistoryBatch(): Promise<IteratorResult<MessageType>[] | undefined> {
    const firstResult = await this.#next();
    if (!firstResult) {
      return undefined;
    }
    const batch = { results: [firstResult], isEnded: false };
    const timeout = Promise.withResolvers<void>();
    const timer = setTimeout(timeout.resolve, MAX_BATCH_READ_MS);
    // One race per batch: racing every read doubles the time spent here
    await Promise.race([this.#fillHistoryBatch(batch), timeout.promise]);
    clearTimeout(timer);
    batch.isEnded = true;
    return batch.results;
  }

  /** Adds results until the batch is full. A read that fails or outlasts the batch is kept. */
  async #fillHistoryBatch(batch: {
    results: IteratorResult<MessageType>[];
    isEnded: boolean;
  }): Promise<void> {
    const startTime = performance.now();
    let bytes = 0;
    let result = batch.results[0];
    while (result && result.type !== "alert") {
      if (result.type === "message-event") {
        bytes += result.msgEvent.sizeInBytes;
      }
      if (
        batch.results.length >= MAX_BATCH_RESULTS ||
        bytes >= MAX_BATCH_BYTES ||
        // The timeout can't fire while reads resolve without leaving the microtask queue
        performance.now() - startTime >= MAX_BATCH_READ_MS ||
        this.#abort?.aborted === true
      ) {
        return;
      }
      const read = this.#iter.next();
      this.#keptRead = read;
      try {
        result = (await read).value;
      } catch {
        return;
      }
      if (batch.isEnded) {
        return;
      }
      this.#keptRead = undefined;
      if (result) {
        batch.results.push(result);
      }
    }
  }

  public async readUntil(end: Time): ReturnType<IMessageCursor<MessageType>["readUntil"]> {
    // Assign to a variable to fool typescript control flow analysis which does not understand
    // that this value could change after the _await_
    const isAborted = this.#abort?.aborted;
    if (isAborted === true) {
      return undefined;
    }

    const results: IteratorResult<MessageType>[] = [];

    for (;;) {
      const read = this.#read();
      const result = await read;
      if (this.#abort?.aborted === true) {
        return undefined;
      }

      if (result.done === true) {
        break;
      }

      const value = result.value;
      if (value.type === "stamp" && compare(value.stamp, end) >= 0) {
        this.#keptRead = read;
        break;
      }
      if (value.type === "message-event" && compare(value.msgEvent.receiveTime, end) > 0) {
        this.#keptRead = read;
        break;
      }
      results.push(value);
    }

    return results;
  }

  public async end(): ReturnType<IMessageCursor<MessageType>["end"]> {
    this.#keptRead = undefined;
    await this.#iter.return?.();
  }
}

export { IteratorCursor };
