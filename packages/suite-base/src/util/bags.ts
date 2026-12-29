// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import type { Bag } from "@foxglove/rosbag";
import { Time, compare, isLessThan, isGreaterThan } from "@foxglove/rostime";

export function getBagChunksOverlapCount(
  chunkInfos: readonly { startTime: Time; endTime: Time }[],
): number {
  const sorted = chunkInfos.slice().sort((left, right) => compare(left.startTime, right.startTime));
  let maxEndTime = { sec: -Infinity, nsec: 0 };
  let overlaps = 0;
  sorted.forEach(({ startTime, endTime }) => {
    if (isLessThan(startTime, maxEndTime)) {
      overlaps += 1;
    }
    if (isGreaterThan(endTime, maxEndTime)) {
      maxEndTime = endTime;
    }
  });
  return overlaps;
}

/**
 * For each of `topics` with messages at or before `time`, the chunks that can hold the latest one.
 * Topics whose latest message is likely in the same chunk are next to each other.
 */
export function latestMessageChunks(
  { chunkInfos, connections }: Pick<Bag, "chunkInfos" | "connections">,
  topics: { has(topic: string): boolean },
  time: Time,
): { topic: string; chunkInfos: Bag["chunkInfos"] }[] {
  const newestFirst = chunkInfos
    .filter((chunk) => compare(chunk.startTime, time) <= 0)
    .sort((a, b) => compare(b.endTime, a.endTime));
  // `since`: the topic has a message between this and `time`, so chunks that end earlier don't matter
  const found = new Map<string, { topic: string; chunkInfos: Bag["chunkInfos"]; since?: Time }>();
  for (const chunk of newestFirst) {
    for (const { conn, count } of chunk.connections) {
      const topic = connections.get(conn)?.topic;
      if (topic == undefined || count === 0 || !topics.has(topic)) {
        continue;
      }
      let entry = found.get(topic);
      if (!entry) {
        entry = { topic, chunkInfos: [] };
        found.set(topic, entry);
      }
      if (
        (entry.since && compare(chunk.endTime, entry.since) < 0) ||
        // several connections can have the same topic
        entry.chunkInfos.at(-1) === chunk
      ) {
        continue;
      }
      entry.chunkInfos.push(chunk);
      if (!entry.since && compare(chunk.endTime, time) <= 0) {
        entry.since = chunk.startTime;
      }
    }
  }
  return [...found.values()].map(({ topic, chunkInfos: chunks }) => ({
    topic,
    chunkInfos: chunks,
  }));
}
