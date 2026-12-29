// SPDX-License-Identifier: MPL-2.0

import type { IteratorResult } from "./IIterableSource";
import { IteratorCursor } from "./IteratorCursor";

/** A message every `intervalSec` seconds */
async function* messages(
  count: number,
  {
    intervalSec = 1,
    sizeInBytes = 10,
    error,
  }: { intervalSec?: number; sizeInBytes?: number; error?: Error } = {},
): AsyncIterableIterator<IteratorResult<Uint8Array>> {
  for (let i = 0; i < count; i++) {
    yield {
      type: "message-event",
      msgEvent: {
        topic: "/a",
        schemaName: "S",
        receiveTime: { sec: i * intervalSec, nsec: 0 },
        message: new Uint8Array(0),
        sizeInBytes,
      },
    };
  }
  if (error) {
    throw error;
  }
}

async function batchSizes(cursor: IteratorCursor<Uint8Array>, durationMs?: number) {
  const sizes: number[] = [];
  for (;;) {
    const batch = await cursor.nextBatch(durationMs);
    if (!batch) {
      return sizes;
    }
    sizes.push(batch.length);
  }
}

describe("IteratorCursor nextBatch", () => {
  beforeEach(() => {
    // Batches also end after some time reading; tests must not depend on the machine's speed
    vi.spyOn(performance, "now").mockReturnValue(0);
  });

  it("ends a batch with the first message past its duration", async () => {
    const sizes = await batchSizes(new IteratorCursor(messages(5)), 1000);

    expect(sizes).toEqual([3, 2]);
  });

  it("fills a batch without a duration however long the messages span", async () => {
    const sizes = await batchSizes(new IteratorCursor(messages(1100, { intervalSec: 60 })));

    expect(sizes).toEqual([512, 512, 76]);
  });

  it("ends a batch without a duration once it holds 1 MiB", async () => {
    const sizes = await batchSizes(new IteratorCursor(messages(5, { sizeInBytes: 600_000 })));

    expect(sizes).toEqual([2, 2, 1]);
  });

  it("ends a batch without a duration when reading takes long", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 10));

    const sizes = await batchSizes(new IteratorCursor(messages(4)));

    expect(sizes).toEqual([2, 2]);
  });

  it("returns the messages read before an error, then throws it", async () => {
    const cursor = new IteratorCursor(messages(3, { error: new Error("connection lost") }));

    expect(await cursor.nextBatch()).toHaveLength(3);
    await expect(cursor.nextBatch()).rejects.toThrow("connection lost");
  });
});
