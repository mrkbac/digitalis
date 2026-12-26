// SPDX-License-Identifier: MPL-2.0

import type { Raster } from "./decodeChunk";
import { copyRaster, createRaster, samplePixel, shrinkRaster } from "./raster";

const gray = (width: number, values: number[]): Raster => ({
  width,
  height: values.length / width,
  values: Float32Array.from(values),
});

const RANGE = { min: 0, max: 255 };

function sample(raster: Raster, x: number, y: number): number[] {
  const target = new Uint8ClampedArray(4);
  samplePixel({ raster, x: 0, y: 0 }, x, y, RANGE, target, 0);
  return [...target];
}

describe("raster", () => {
  it("copies only the part that overlaps", () => {
    const target = createRaster(2, 2, "gray");
    copyRaster({ raster: gray(2, [1, 2, 3, 4]), x: 4, y: 4 }, { raster: target, x: 5, y: 3 });
    expect(target).toMatchObject({ values: Float32Array.of(NaN, NaN, 2, NaN) });
  });

  it("averages and leaves out missing values", () => {
    const source = gray(3, [1, 3, 9, 5, NaN, 7]);
    expect(shrinkRaster(source, 2, { x: 0, y: 0, width: 2, height: 1 })).toMatchObject({
      values: Float32Array.of(3, 8),
    });
  });

  it("interpolates between pixel centers and repeats the edge", () => {
    const raster = gray(2, [0, 100]);
    expect(sample(raster, 0.5, 0.5)).toEqual([0, 0, 0, 255]);
    expect(sample(raster, 1, 0.5)).toEqual([50, 50, 50, 255]);
    expect(sample(raster, 2, 0.5)).toEqual([100, 100, 100, 255]);
  });

  it("fades out next to missing pixels without changing the color", () => {
    expect(sample(gray(2, [100, NaN]), 1, 0.5)).toEqual([100, 100, 100, 128]);
    const rgba = Uint8ClampedArray.of(200, 100, 50, 255, 0, 0, 0, 0);
    expect(sample({ width: 2, height: 1, rgba }, 1, 0.5)).toEqual([200, 100, 50, 128]);
  });
});
