// SPDX-License-Identifier: MPL-2.0

import { decodeChunk } from "./decodeChunk";
import { openTestTiff, writeTiff } from "./testTiff";

it("finds the strips of a big-endian file", async () => {
  const data = writeTiff([{ width: 1, height: 200, rowsPerStrip: 1, sample: (_x, y) => y }], {
    epsg: 4326,
    x: 0,
    y: 0,
    pixelSize: 1,
    littleEndian: false,
  });
  const { file } = await openTestTiff(data);
  const { blocks } = await file.levels[0]!.readChunk({ x0: 0, y0: 0, x1: 1, y1: 200 }, 1);
  expect(blocks.map(({ planes }) => new Uint8Array(planes[0]!)[0])).toEqual(
    Array.from({ length: 200 }, (_unused, y) => y),
  );
});

it.each([{ littleEndian: true }, { littleEndian: false }])(
  "undoes the predictor of 16-bit samples (little-endian: $littleEndian)",
  async ({ littleEndian }) => {
    // Differences; adding 1000 (0x03e8) twice carries from the low to the high byte
    const differences = [1000, 1000, 60000];
    const data = writeTiff(
      [{ width: 3, height: 1, bits: 16, predictor: 2, sample: (x) => differences[x]! }],
      { epsg: 4326, x: 0, y: 0, pixelSize: 1, littleEndian },
    );
    const { file } = await openTestTiff(data);
    const job = await file.levels[0]!.readChunk({ x0: 0, y0: 0, x1: 3, y1: 1 }, 1);
    const { raster } = await decodeChunk(job);
    expect("values" in raster && Array.from(raster.values)).toEqual([1000, 2000, 62000]);
  },
);
