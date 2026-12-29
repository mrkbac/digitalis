// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import type { Bag } from "@foxglove/rosbag";
import { Time, fromSec } from "@foxglove/rostime";

import permutations from "@digitalis/suite-base/test/permutations";

import { getBagChunksOverlapCount, latestMessageChunks } from "./bags";

const expectChunkOverlaps = (
  elements: { startTime: Time; endTime: Time }[],
  expectedSize: number,
) => {
  for (const permutation of permutations(elements)) {
    expect(getBagChunksOverlapCount(permutation)).toBe(expectedSize);
  }
};

const times = (input: [number, number][]) =>
  input.map(([start, end]) => ({
    startTime: fromSec(start),
    endTime: fromSec(end),
  }));

describe("getBagChunksOverlapCount", () => {
  it("returns zero when chunks do not overlap", () => {
    const elements = times([
      [1, 2],
      [2, 3],
      [3.5, 5],
      [6, 6],
      [6, 6],
      [6.5, 7],
    ]);
    expectChunkOverlaps(elements, 0);
  });

  it("returns one when two elements overlap", () => {
    const elements = times([
      [0, 1],
      [1, 2],
      [1.9, 2.1],
      [3, 4],
    ]);
    expectChunkOverlaps(elements, 1);
  });

  it("returns two when two separate pairs of elements overlap", () => {
    const elements = times([
      [0, 1],
      [0.5, 1.5],
      [4, 5],
      [6, 7],
      [6.5, 7.5],
    ]);
    expectChunkOverlaps(elements, 2);
  });

  it("returns the number of elements minus one when they all overlap", () => {
    const elements = times([
      [0, 1],
      [0, 1],
      [0.5, 1.5],
      [0.9, 1.9],
    ]);
    expectChunkOverlaps(elements, 3);
  });
});

describe("latestMessageChunks", () => {
  const chunk = (start: number, end: number, conns: number[]) =>
    ({
      startTime: { sec: start, nsec: 0 },
      endTime: { sec: end, nsec: 0 },
      connections: conns.map((conn) => ({ conn, count: 1 })),
    }) as Bag["chunkInfos"][number];
  const connections = new Map(
    ["/a", "/b", "/b"].map((topic, conn) => [conn, { conn, topic }]),
  ) as Bag["connections"];
  const a0 = chunk(0, 10, [0]);
  const b1 = chunk(10, 20, [1, 2]);
  const ab2 = chunk(20, 30, [0, 1]);
  const a3 = chunk(30, 40, [0]);

  it("leaves out chunks that end before a topic's latest message", () => {
    expect(
      latestMessageChunks({ chunkInfos: [a0, b1, ab2, a3], connections }, new Set(["/a", "/b"]), {
        sec: 35,
        nsec: 0,
      }),
    ).toEqual([
      // a3 may only hold later messages
      { topic: "/a", chunkInfos: [a3, ab2] },
      { topic: "/b", chunkInfos: [ab2, b1] },
    ]);
  });

  it("keeps chunks that overlap the one with the latest message", () => {
    const long = chunk(0, 26, [0]);

    expect(
      latestMessageChunks({ chunkInfos: [a0, long, ab2], connections }, new Set(["/a"]), {
        sec: 50,
        nsec: 0,
      }),
    ).toMatchObject([{ topic: "/a", chunkInfos: [ab2, long] }]);
  });
});
