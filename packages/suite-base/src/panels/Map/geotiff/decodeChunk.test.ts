// SPDX-License-Identifier: MPL-2.0

import { type ChunkFormat, type DecodeJob, decodeChunk, firstCell } from "./decodeChunk";

function createJob(
  data: ArrayLike<number>,
  size: { width: number; height: number; factor?: number },
  format: Partial<ChunkFormat> = {},
): DecodeJob {
  return {
    format: {
      compression: 1,
      decoderParameters: {
        tileWidth: size.width,
        tileHeight: size.height,
        predictor: 1,
        bitsPerSample: [8],
        planarConfiguration: 1,
      },
      blockWidth: size.width,
      blockSamples: 1,
      bitsPerSample: 8,
      sampleFormat: 1,
      littleEndian: true,
      color: { kind: "gray" },
      noData: undefined,
      ...format,
    },
    blocks: [{ y: 0, rows: size.height, planes: [Uint8Array.from(data).buffer] }],
    blockX: 0,
    x: 0,
    y: 0,
    width: size.width,
    height: size.height,
    factor: size.factor ?? 1,
  };
}

async function decodeValues(job: DecodeJob): Promise<number[]> {
  const { raster } = await decodeChunk(job);
  return [...("values" in raster ? raster.values : raster.rgba)];
}

describe("decodeChunk", () => {
  it("averages single-band values, leaves out missing ones, and reports the full range", async () => {
    const job = createJob(
      [10, 20, 0, 0, 30, 0, 0, 0],
      { width: 4, height: 2, factor: 2 },
      { noData: 0 },
    );
    const chunk = await decodeChunk(job);
    expect(chunk).toMatchObject({ x: 0, y: 0, min: 10, max: 30 });
    expect(chunk.raster).toMatchObject({ width: 2, height: 1 });
    expect(await decodeValues(job)).toEqual([20, NaN]);
  });

  it("weights colors by their opacity when averaging", async () => {
    const data = [200, 100, 0, 255, 0, 0, 0, 0, 100, 100, 0, 255, 0, 0, 0, 0];
    const rgba: Partial<ChunkFormat> = { blockSamples: 4, color: { kind: "rgb", hasAlpha: true } };
    const job = createJob(data, { width: 2, height: 2, factor: 2 }, rgba);
    expect(await decodeValues(job)).toEqual([150, 100, 0, 128]);
  });

  it("looks up palette colors", async () => {
    const colorMap = [0, 255 * 256, 0, 128 * 256, 64 * 256, 0]; // red, green, blue of 2 colors
    const job = createJob(
      [1, 0],
      { width: 2, height: 1 },
      { color: { kind: "palette", colorMap } },
    );
    expect(await decodeValues(job)).toEqual([255, 128, 0, 255, 0, 0, 64, 255]);
  });

  it("converts YCbCr", async () => {
    const job = createJob(
      [76, 85, 255, 255, 128, 128],
      { width: 2, height: 1 },
      { blockSamples: 3, color: { kind: "ycbcr" } },
    );
    expect(await decodeValues(job)).toEqual([254, 0, 0, 255, 255, 255, 255, 255]);
  });

  it("unpacks samples smaller than a byte; each row starts at a byte", async () => {
    const job = createJob([0b10100000, 0b01000000], { width: 3, height: 2 }, { bitsPerSample: 1 });
    expect(await decodeValues(job)).toEqual([1, 0, 1, 0, 1, 0]);
  });

  it("leaves the rest of truncated blocks empty", async () => {
    const job = createJob([1, 2], { width: 2, height: 2 });
    expect(await decodeValues(job)).toEqual([1, 2, NaN, NaN]);
  });

  it("covers every cell of the shrunk image exactly once", () => {
    // Chunks of 10 pixels, shrunk by 4
    const ends = [0, 10, 20, 30, 40].map((x) => firstCell(x, 4));
    expect(ends).toEqual([0, 2, 5, 7, 10]);
  });
});
