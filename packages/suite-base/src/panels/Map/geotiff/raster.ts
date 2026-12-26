// SPDX-License-Identifier: MPL-2.0

import type { Raster } from "./decodeChunk";

/** A raster at a position of a larger image. */
export type PlacedRaster = { raster: Raster; x: number; y: number };

export function createRaster(width: number, height: number, kind: "gray" | "color"): Raster {
  return kind === "gray"
    ? { width, height, values: new Float32Array(width * height).fill(NaN) }
    : { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
}

export function rasterBytes(raster: Raster): number {
  return "rgba" in raster ? raster.rgba.byteLength : raster.values.byteLength;
}

/** Copy the part of `source` that overlaps `target`. */
export function copyRaster(source: PlacedRaster, target: PlacedRaster): void {
  const from = source.raster;
  const to = target.raster;
  const x0 = Math.max(source.x, target.x);
  const x1 = Math.min(source.x + from.width, target.x + to.width);
  const y0 = Math.max(source.y, target.y);
  const y1 = Math.min(source.y + from.height, target.y + to.height);
  if (x1 <= x0) {
    return;
  }
  for (let y = y0; y < y1; y++) {
    const at = (y - source.y) * from.width + x0 - source.x;
    const toAt = (y - target.y) * to.width + x0 - target.x;
    const count = x1 - x0;
    if ("rgba" in from && "rgba" in to) {
      to.rgba.set(from.rgba.subarray(at * 4, (at + count) * 4), toAt * 4);
    } else if ("values" in from && "values" in to) {
      to.values.set(from.values.subarray(at, at + count), toAt);
    }
  }
}

/** Average `factor` x `factor` pixels of a part of `source`. x, y, width, height are in cells. */
export function shrinkRaster(
  source: Raster,
  factor: number,
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
): Raster {
  const result = createRaster(width, height, "values" in source ? "gray" : "color");
  if (factor === 1) {
    copyRaster({ raster: source, x: 0, y: 0 }, { raster: result, x, y });
    return result;
  }
  for (let cellY = 0; cellY < height; cellY++) {
    const y1 = Math.min((y + cellY + 1) * factor, source.height);
    for (let cellX = 0; cellX < width; cellX++) {
      const x1 = Math.min((x + cellX + 1) * factor, source.width);
      const cell = cellY * width + cellX;
      let r = 0;
      let g = 0;
      let b = 0;
      let weight = 0;
      let count = 0;
      for (let sy = (y + cellY) * factor; sy < y1; sy++) {
        for (let sx = (x + cellX) * factor; sx < x1; sx++) {
          const at = sy * source.width + sx;
          count++;
          if ("values" in source) {
            const value = source.values[at]!;
            if (!Number.isNaN(value)) {
              r += value;
              weight++;
            }
          } else {
            const alpha = source.rgba[at * 4 + 3]!;
            r += source.rgba[at * 4]! * alpha;
            g += source.rgba[at * 4 + 1]! * alpha;
            b += source.rgba[at * 4 + 2]! * alpha;
            weight += alpha;
          }
        }
      }
      if (weight === 0) {
        continue;
      }
      if ("values" in result) {
        result.values[cell] = r / weight;
      } else {
        result.rgba[cell * 4] = r / weight;
        result.rgba[cell * 4 + 1] = g / weight;
        result.rgba[cell * 4 + 2] = b / weight;
        result.rgba[cell * 4 + 3] = weight / count;
      }
    }
  }
  return result;
}

/** Gray levels for single-band values. */
export type GrayRange = { min: number; max: number };

/**
 * Bilinear interpolation at x, y (0.5, 0.5 is the center of the first pixel) into a pixel of
 * `target`. Transparent pixels don't bleed their color into their neighbors.
 */
export function samplePixel(
  { raster, x: originX, y: originY }: PlacedRaster,
  x: number,
  y: number,
  range: GrayRange,
  target: Uint8ClampedArray,
  at: number,
): void {
  const { width, height } = raster;
  const px = Math.min(Math.max(x - 0.5 - originX, 0), width - 1);
  const py = Math.min(Math.max(y - 0.5 - originY, 0), height - 1);
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const tx = px - x0;
  const ty = py - y0;
  const right = x0 + 1 < width ? 1 : 0;
  const i00 = y0 * width + x0;
  const i01 = i00 + right;
  const i10 = y0 + 1 < height ? i00 + width : i00;
  const i11 = i10 + right;
  let w00 = (1 - tx) * (1 - ty);
  let w01 = tx * (1 - ty);
  let w10 = (1 - tx) * ty;
  let w11 = tx * ty;

  if ("values" in raster) {
    const { values } = raster;
    let v00 = values[i00]!;
    let v01 = values[i01]!;
    let v10 = values[i10]!;
    let v11 = values[i11]!;
    let weight = 1;
    if (Number.isNaN(v00 + v01 + v10 + v11)) {
      if (Number.isNaN(v00)) {
        v00 = w00 = 0;
      }
      if (Number.isNaN(v01)) {
        v01 = w01 = 0;
      }
      if (Number.isNaN(v10)) {
        v10 = w10 = 0;
      }
      if (Number.isNaN(v11)) {
        v11 = w11 = 0;
      }
      weight = w00 + w01 + w10 + w11;
      if (weight === 0) {
        return;
      }
    }
    const value = (v00 * w00 + v01 * w01 + v10 * w10 + v11 * w11) / weight;
    const scale = range.max > range.min ? 255 / (range.max - range.min) : 0;
    target[at] = target[at + 1] = target[at + 2] = (value - range.min) * scale;
    target[at + 3] = 255 * weight;
    return;
  }

  const { rgba } = raster;
  const a00 = rgba[i00 * 4 + 3]!;
  const a01 = rgba[i01 * 4 + 3]!;
  const a10 = rgba[i10 * 4 + 3]!;
  const a11 = rgba[i11 * 4 + 3]!;
  let alpha = 255;
  if ((a00 & a01 & a10 & a11) !== 255) {
    w00 *= a00;
    w01 *= a01;
    w10 *= a10;
    w11 *= a11;
    alpha = w00 + w01 + w10 + w11;
    if (alpha === 0) {
      return;
    }
    w00 /= alpha;
    w01 /= alpha;
    w10 /= alpha;
    w11 /= alpha;
  }
  for (let c = 0; c < 3; c++) {
    target[at + c] =
      rgba[i00 * 4 + c]! * w00 +
      rgba[i01 * 4 + c]! * w01 +
      rgba[i10 * 4 + c]! * w10 +
      rgba[i11 * 4 + c]! * w11;
  }
  target[at + 3] = alpha;
}
