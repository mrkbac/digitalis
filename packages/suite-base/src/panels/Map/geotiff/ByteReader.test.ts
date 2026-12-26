// SPDX-License-Identifier: MPL-2.0

import { ByteReader } from "./ByteReader";

const KB = 1024;

describe("ByteReader", () => {
  it("joins neighboring reads and gives each its own bytes", async () => {
    const file = Uint8Array.from({ length: 200 * KB }, (_unused, i) => i % 251);
    const fetchRange = vi.fn(
      async (offset: number, length: number) => file.slice(offset, offset + length).buffer,
    );
    const reader = new ByteReader(fetchRange);

    const parts = await Promise.all([
      reader.read(150 * KB, 10),
      reader.read(20, 5),
      reader.read(0, 10),
    ]);

    expect(fetchRange.mock.calls).toEqual([
      [0, 25],
      [150 * KB, 10],
    ]);
    expect(parts.map((part) => [...new Uint8Array(part)])).toEqual([
      [...file.slice(150 * KB, 150 * KB + 10)],
      [...file.slice(20, 25)],
      [...file.slice(0, 10)],
    ]);
  });

  it("fails only the reads of the request that failed", async () => {
    const reader = new ByteReader(async (offset, length) => {
      if (offset === 0) {
        throw new Error("offline");
      }
      return new ArrayBuffer(length);
    });
    const results = await Promise.allSettled([reader.read(0, 4), reader.read(900 * KB, 4)]);
    expect(results.map(({ status }) => status)).toEqual(["rejected", "fulfilled"]);
  });
});
