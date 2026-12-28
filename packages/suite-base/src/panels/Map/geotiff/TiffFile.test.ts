// SPDX-License-Identifier: MPL-2.0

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
