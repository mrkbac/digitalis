// SPDX-License-Identifier: MPL-2.0

import { ChunkMessageIndex } from "./ChunkCursor.ts";
import { Opcode } from "./constants.ts";
import { record, uint16LE, uint64LE, uint32PrefixedBytes } from "./testUtils.ts";
import type { ChunkIndex } from "./types.ts";

const CHUNK: ChunkIndex = {
  messageStartTime: 0n,
  messageEndTime: 2n ** 63n,
  chunkStartOffset: 0n,
  chunkLength: 0n,
  messageIndexOffsets: new Map(),
  messageIndexLength: 0n,
  compression: "",
  compressedSize: 0n,
  uncompressedSize: 0n,
};

/** The index of a chunk whose channels have these `[logTime, offset]` entries */
function parse(channels: Record<number, [logTime: number, offset: number][]>): unknown[] {
  const bytes = Object.entries(channels).flatMap(([id, entries]) => [
    ...record(Opcode.MESSAGE_INDEX, [
      ...uint16LE(Number(id)),
      ...uint32PrefixedBytes(
        new Uint8Array(
          entries.flatMap(([logTime, offset]) => [
            ...uint64LE(BigInt(logTime)),
            ...uint64LE(BigInt(offset)),
          ]),
        ),
      ),
    ]),
  ]);
  const index = ChunkMessageIndex.parse(new DataView(new Uint8Array(bytes).buffer), CHUNK);
  return [...index.logTimes].map((logTime, i) => [
    Number(logTime),
    index.offsets[i],
    index.channelIds[i],
  ]);
}

describe("ChunkMessageIndex.parse", () => {
  it("merges channels whose messages alternate", () => {
    expect(
      parse({
        1: [
          [10, 0],
          [30, 200],
        ],
        2: [
          [20, 100],
          [30, 300],
        ],
      }),
    ).toEqual([
      [10, 0, 1],
      [20, 100, 2],
      [30, 200, 1],
      [30, 300, 2],
    ]);
  });

  it("sorts by log time when messages were written out of time order", () => {
    expect(
      parse({
        1: [
          [30, 0],
          [10, 200],
        ],
        2: [
          [20, 100],
          [10, 300],
        ],
      }),
    ).toEqual([
      [10, 200, 1],
      [10, 300, 2],
      [20, 100, 2],
      [30, 0, 1],
    ]);
  });

  it("sorts messages at offsets above 32 bits", () => {
    const far = 2 ** 32 + 5;
    expect(parse({ 1: [[20, far]], 2: [[10, 7]] })).toEqual([
      [10, 7, 2],
      [20, far, 1],
    ]);
  });

  it("sorts by the whole log time, not only its lower 32 bits", () => {
    const late = 2 ** 32 + 1;
    expect(
      parse({
        1: [
          [late, 0],
          [2, 100],
        ],
      }),
    ).toEqual([
      [2, 100, 1],
      [late, 0, 1],
    ]);
  });

  it("sorts a message at the largest 32-bit offset", () => {
    expect(parse({ 1: [[20, 0xffffffff]], 2: [[10, 7]] })).toEqual([
      [10, 7, 2],
      [20, 0xffffffff, 1],
    ]);
  });
});
