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

  describe("while a read stays pending", () => {
    const at = (sec: number): IteratorResult<Uint8Array> => ({
      type: "stamp",
      stamp: { sec, nsec: 0 },
    });

    /** Reads two results, then waits for `finishRead` or `failRead` */
    function createSlowCursor(abort?: AbortSignal) {
      const slowRead = Promise.withResolvers<IteratorResult<Uint8Array>>();
      async function* results() {
        yield at(0);
        yield at(1);
        yield await slowRead.promise;
        yield at(3);
      }
      return {
        cursor: new IteratorCursor(results(), abort),
        finishRead: () => {
          slowRead.resolve(at(2));
        },
        failRead: slowRead.reject,
      };
    }

    it("returns the results it has, and the pending one from the next batch", async () => {
      const { cursor, finishRead } = createSlowCursor();

      expect(await cursor.nextBatch()).toEqual([at(0), at(1)]);
      finishRead();

      expect(await cursor.nextBatch()).toEqual([at(2), at(3)]);
      expect(await cursor.nextBatch()).toBeUndefined();
    });

    it("returns the pending result from a batch with a duration", async () => {
      const { cursor, finishRead } = createSlowCursor();
      await cursor.nextBatch();
      finishRead();

      expect(await cursor.nextBatch(17)).toEqual([at(2), at(3)]);
    });

    it("returns the pending result from readUntil once its end is past it", async () => {
      const { cursor, finishRead } = createSlowCursor();
      await cursor.nextBatch();
      finishRead();

      expect(await cursor.readUntil({ sec: 2, nsec: 0 })).toEqual([]);
      expect(await cursor.readUntil({ sec: 3, nsec: 0 })).toEqual([at(2)]);
      expect(await cursor.nextBatch()).toEqual([at(3)]);
    });

    it.each([
      ["nextBatch", async (cursor: IteratorCursor<Uint8Array>) => await cursor.nextBatch()],
      ["nextBatch(17)", async (cursor: IteratorCursor<Uint8Array>) => await cursor.nextBatch(17)],
      [
        "readUntil",
        async (cursor: IteratorCursor<Uint8Array>) => await cursor.readUntil({ sec: 9, nsec: 0 }),
      ],
    ])("throws the pending read's error from %s", async (_name, read) => {
      const { cursor, failRead } = createSlowCursor();
      await cursor.nextBatch();
      failRead(new Error("connection lost"));
      // Nobody waits for the read when it fails; vitest reports an unhandled rejection
      await new Promise((resolve) => setTimeout(resolve, 0));

      await expect(read(cursor)).rejects.toThrow("connection lost");
    });

    it("reads nothing more once aborted", async () => {
      const abort = new AbortController();
      const { cursor, finishRead } = createSlowCursor(abort.signal);
      await cursor.nextBatch();
      abort.abort();
      finishRead();

      expect(await cursor.nextBatch()).toBeUndefined();
      expect(await cursor.readUntil({ sec: 9, nsec: 0 })).toBeUndefined();
    });

    it("reads nothing more once ended", async () => {
      const { cursor, finishRead } = createSlowCursor();
      await cursor.nextBatch();
      const ended = cursor.end();
      finishRead();
      await ended;

      expect(await cursor.nextBatch()).toBeUndefined();
    });
  });
});
