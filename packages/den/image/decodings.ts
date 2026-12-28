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

/**
 * What a chroma sample (0..255, centered on 128) adds to or subtracts from the luma value.
 * Adapted from:
 * https://github.com/ros2/rviz/blob/e8838720e57b56cc0d50e05b00b28bee3c5dc9ee/rviz_default_plugins/src/rviz_default_plugins/displays/image/ros_image_texture.cpp#L332
 */
const chromaTable = (factor: number) =>
  Int16Array.from({ length: 256 }, (_v, i) => Math.trunc((factor * (i - 128)) / 1000));
const V_TO_RED = chromaTable(1403);
const U_TO_GREEN = chromaTable(344);
const V_TO_GREEN = chromaTable(714);
const U_TO_BLUE = chromaTable(1770);

/** Decodes 4:2:2 images: 4 bytes hold 2 pixels, `offsets` tells where each sample sits in them. */
function decodeYUV422(
  data: Uint8Array,
  width: number,
  height: number,
  step: number,
  offsets: { y1: number; u: number; y2: number; v: number },
  output: Uint8ClampedArray,
): void {
  const { y1: y1Offset, u: uOffset, y2: y2Offset, v: vOffset } = offsets;
  for (let row = 0; row < height; row++) {
    let inIdx = row * step;
    let outIdx = row * width * 4;
    for (let col = 0; col < width; col += 2) {
      const y1 = data[inIdx + y1Offset]!;
      const u = data[inIdx + uOffset]!;
      const y2 = data[inIdx + y2Offset]!;
      const v = data[inIdx + vOffset]!;
      const red = V_TO_RED[v]!;
      const green = U_TO_GREEN[u]! + V_TO_GREEN[v]!;
      const blue = U_TO_BLUE[u]!;

      output[outIdx] = y1 + red;
      output[outIdx + 1] = y1 - green;
      output[outIdx + 2] = y1 + blue;
      output[outIdx + 3] = 255;

      output[outIdx + 4] = y2 + red;
      output[outIdx + 5] = y2 - green;
      output[outIdx + 6] = y2 + blue;
      output[outIdx + 7] = 255;

      inIdx += 4;
      outIdx += 8;
    }
  }
}

export function decodeUYVY(
  uyvy: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
): void {
  if (step < width * 2) {
    throw new Error(`UYVY image row step (${step}) must be at least 2*width (${width * 2})`);
  }
  decodeYUV422(uyvy, width, height, step, { u: 0, y1: 1, v: 2, y2: 3 }, output);
}

export function decodeYUYV(
  yuyv: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
): void {
  if (step < width * 2) {
    throw new Error(`YUYV image row step (${step}) must be at least 2*width (${width * 2})`);
  }
  decodeYUV422(yuyv, width, height, step, { y1: 0, u: 1, y2: 2, v: 3 }, output);
}

/**
 * Decodes 4:2:0 YUV images: a full-resolution Y plane followed by quarter-resolution chroma.
 * - `i420`: planar, a U plane then a V plane, each with a row stride of ceil(step / 2)
 * - `nv12` / `nv21`: semi-planar, one interleaved UV (or VU) plane with a row stride of `step`
 */
export function decodeYUV420(
  data: Uint8Array,
  width: number,
  height: number,
  step: number,
  layout: "i420" | "nv12" | "nv21",
  output: Uint8ClampedArray,
): void {
  // Semi-planar rows also hold the interleaved chroma, which needs a full pair for an odd last pixel
  const minStep = layout === "i420" ? width : 2 * Math.ceil(width / 2);
  if (step < minStep) {
    throw new Error(`YUV420 (${layout}) image row step (${step}) must be at least ${minStep}`);
  }
  const chromaRows = Math.ceil(height / 2);
  const chromaStep = layout === "i420" ? Math.ceil(step / 2) : step;
  const ySize = step * height;
  const chromaSize = chromaStep * chromaRows;
  const expectedSize = ySize + (layout === "i420" ? 2 * chromaSize : chromaSize);
  if (data.length < expectedSize) {
    throw new Error(
      `YUV420 (${layout}) image data is truncated: expected at least ${expectedSize} bytes, got ${data.length}`,
    );
  }
  // Offset of the first U and V sample and the distance between neighboring chroma samples
  const [uStart, vStart, chromaPixelStride] =
    layout === "i420"
      ? [ySize, ySize + chromaSize, 1]
      : layout === "nv12"
        ? [ySize, ySize + 1, 2]
        : [ySize + 1, ySize, 2];

  let outIdx = 0;
  for (let row = 0; row < height; row++) {
    const yRow = row * step;
    const chromaRow = (row >> 1) * chromaStep;
    for (let col = 0; col < width; col++) {
      const chromaOff = chromaRow + (col >> 1) * chromaPixelStride;
      const y = data[yRow + col]!;
      const u = data[uStart + chromaOff]!;
      const v = data[vStart + chromaOff]!;
      output[outIdx++] = y + V_TO_RED[v]!;
      output[outIdx++] = y - U_TO_GREEN[u]! - V_TO_GREEN[v]!;
      output[outIdx++] = y + U_TO_BLUE[u]!;
      output[outIdx++] = 255;
    }
  }
}

export function decodeRGB8(
  rgb: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
): void {
  if (step < width * 3) {
    throw new Error(`RGB8 image row step (${step}) must be at least 3*width (${width * 3})`);
  }
  let outIdx = 0;

  for (let row = 0; row < height; row++) {
    const rowStart = row * step;
    for (let col = 0; col < width; col++) {
      const inIdx = rowStart + col * 3;
      const r = rgb[inIdx]!;
      const g = rgb[inIdx + 1]!;
      const b = rgb[inIdx + 2]!;

      output[outIdx++] = r;
      output[outIdx++] = g;
      output[outIdx++] = b;
      output[outIdx++] = 255;
    }
  }
}

export function decodeRGBA8(
  rgba: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
): void {
  if (step < width * 4) {
    throw new Error(`RGBA8 image row step (${step}) must be at least 4*width (${width * 4})`);
  }
  // Rows missing from `rgba` stay blank and rows beyond `output` are dropped: set() would throw
  const rowBytes = width * 4;
  for (let row = 0; row < height && row * rowBytes < output.length; row++) {
    const inStart = row * step;
    const outStart = row * rowBytes;
    const count = Math.min(rowBytes, output.length - outStart);
    output.set(rgba.subarray(inStart, inStart + count), outStart);
  }
}

export function decodeBGRA8(
  rgba: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
): void {
  if (step < width * 4) {
    throw new Error(`BGRA8 image row step (${step}) must be at least 4*width (${width * 4})`);
  }
  let outIdx = 0;

  for (let row = 0; row < height; row++) {
    const rowStart = row * step;
    for (let col = 0; col < width; col++) {
      const inIdx = rowStart + col * 4;
      const b = rgba[inIdx]!;
      const g = rgba[inIdx + 1]!;
      const r = rgba[inIdx + 2]!;
      const a = rgba[inIdx + 3]!;

      output[outIdx++] = r;
      output[outIdx++] = g;
      output[outIdx++] = b;
      output[outIdx++] = a;
    }
  }
}

export function decodeBGR8(
  bgr: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
): void {
  if (step < width * 3) {
    throw new Error(`BGR8 image row step (${step}) must be at least 3*width (${width * 3})`);
  }
  let outIdx = 0;

  for (let row = 0; row < height; row++) {
    const rowStart = row * step;
    for (let col = 0; col < width; col++) {
      const inIdx = rowStart + col * 3;
      const b = bgr[inIdx]!;
      const g = bgr[inIdx + 1]!;
      const r = bgr[inIdx + 2]!;

      output[outIdx++] = r;
      output[outIdx++] = g;
      output[outIdx++] = b;
      output[outIdx++] = 255;
    }
  }
}

export function decodeFloat1c(
  gray: Uint8Array,
  width: number,
  height: number,
  step: number,
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  is_bigendian: boolean,
  output: Uint8ClampedArray,
  options?: {
    colorConverter?: (value: number) => { r: number; g: number; b: number; a: number };
  },
): void {
  if (step < width * 4) {
    throw new Error(`Float image row step (${step}) must be at least 4*width (${width * 4})`);
  }
  const view = new DataView(gray.buffer, gray.byteOffset);
  const converter = options?.colorConverter;

  let outIdx = 0;
  for (let row = 0; row < height; row++) {
    const rowStart = row * step;
    for (let col = 0; col < width; col++) {
      const val = view.getFloat32(rowStart + col * 4, !is_bigendian);
      if (converter && !Number.isNaN(val)) {
        const { r, g, b } = converter(val);
        output[outIdx++] = r * 255;
        output[outIdx++] = g * 255;
        output[outIdx++] = b * 255;
      } else {
        // 0..1 maps to gray; NaN (no reading) is black
        const level = val * 255;
        output[outIdx++] = level;
        output[outIdx++] = level;
        output[outIdx++] = level;
      }
      output[outIdx++] = 255;
    }
  }
}

export function decodeMono8(
  mono8: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
  options?: {
    colorConverter?: (value: number) => { r: number; g: number; b: number; a: number };
  },
): void {
  if (step < width) {
    throw new Error(`Uint8 image row step (${step}) must be at least width (${width})`);
  }
  // Only 256 possible inputs, so run the color converter once per value instead of per pixel.
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    if (options?.colorConverter) {
      const { r, g, b } = options.colorConverter(i);
      lut[i * 3] = r * 255;
      lut[i * 3 + 1] = g * 255;
      lut[i * 3 + 2] = b * 255;
    } else {
      lut[i * 3] = lut[i * 3 + 1] = lut[i * 3 + 2] = i;
    }
  }
  let outIdx = 0;

  for (let row = 0; row < height; row++) {
    const rowStart = row * step;
    for (let col = 0; col < width; col++) {
      const lutIdx = mono8[rowStart + col]! * 3;
      output[outIdx++] = lut[lutIdx]!;
      output[outIdx++] = lut[lutIdx + 1]!;
      output[outIdx++] = lut[lutIdx + 2]!;
      output[outIdx++] = 255;
    }
  }
}

export function decodeMono16(
  mono16: Uint8Array,
  width: number,
  height: number,
  step: number,
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  is_bigendian: boolean,
  output: Uint8ClampedArray,
  options?: {
    minValue?: number;
    maxValue?: number;
    colorConverter?: (value: number) => { r: number; g: number; b: number; a: number };
  },
): void {
  if (step < width * 2) {
    throw new Error(`Uint16 image row step (${step}) must be at least 2*width (${width * 2})`);
  }
  const view = new DataView(mono16.buffer, mono16.byteOffset);

  // Use user-provided max/min values, or default to 0-10000, consistent with image_view's default.
  // References:
  // https://github.com/ros-perception/image_pipeline/blob/42266892502427eb566a4dffa61b009346491ce7/image_view/src/nodes/image_view.cpp#L80-L88
  // https://github.com/ros-visualization/rqt_image_view/blob/fe076acd265a05c11c04f9d04392fda951878f54/src/rqt_image_view/image_view.cpp#L582
  // https://github.com/ros-visualization/rviz/blob/68b464fb6571b8760f91e8eca6fb933ba31190bf/src/rviz/image/ros_image_texture.cpp#L114
  const minValue = options?.minValue ?? 0;
  let maxValue = options?.maxValue ?? 10000;
  if (maxValue === minValue) {
    maxValue = minValue + 1;
  }
  const converter =
    options?.colorConverter ??
    ((value: number) => {
      const level = (value - minValue) / (maxValue - minValue);
      return { r: level, g: level, b: level };
    });

  // Convert each distinct value once instead of per pixel. A color is never 0 here (alpha is 255),
  // so 0 marks the values not seen yet.
  const colors = new Uint32Array(65536);
  const rgba = new Uint8ClampedArray([0, 0, 0, 255]);
  const packedRgba = new Uint32Array(rgba.buffer);
  const pixels = new Uint32Array(output.buffer, output.byteOffset, output.length >> 2);

  let outIdx = 0;
  for (let row = 0; row < height; row++) {
    const rowStart = row * step;
    for (let col = 0; col < width; col++) {
      const value = view.getUint16(rowStart + col * 2, !is_bigendian);
      let color = colors[value]!;
      if (color === 0) {
        const { r, g, b } = converter(value);
        rgba[0] = r * 255;
        rgba[1] = g * 255;
        rgba[2] = b * 255;
        color = colors[value] = packedRgba[0]!;
      }
      pixels[outIdx++] = color;
    }
  }
}

// Specialize the Bayer decode function to a certain encoding. For performance reasons, we use
// new Function() -- this is about 20% faster than a switch statement and .bind().
function makeSpecializedDecodeBayer(
  tl: string,
  tr: string,
  bl: string,
  br: string,
): (
  data: Uint8Array,
  width: number,
  height: number,
  step: number,
  output: Uint8ClampedArray,
) => void {
  // We probably can't afford real debayering/demosaicking, so do something simpler
  // The input array look like a single-plane array of pixels.  However, each pixel represents a one particular color
  // for a group of pixels in the 2x2 region.  For 'rggb', there color representatio for the 2x2 region looks like:
  //
  // R  | G0
  // -------
  // G1 | B
  //
  // In other words, a 2x2 region is represented by one R value, one B value, and two G values.  In sophisticated
  // algorithms, each color will be weighted and interpolated to fill in the missing colors for the pixels.  These
  // algorithms may reach beyond the local 2x2 region and use values from neighboring regions.
  //
  // We'll do something much simpler.  For each group of 2x2, we're replicate the R and B values for all pixels.
  // For the two row, we'll replicate G0 for the green channels, and replicate G1 for the bottom row.
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  return new Function(
    "data",
    "width",
    "height",
    "step",
    "output",
    /* js */ `
  if (step < width) {
    throw new Error(\`Bayer image row step (\${step}) must be at least width (\${width})\`);
  }
  for (let i = 0; i < height / 2; i++) {
    let inIdx = i * 2 * step;
    let outTopIdx = i * 2 * width * 4; // Addresses top row
    let outBottomIdx = (i * 2 + 1) * width * 4; // Addresses bottom row
    for (let j = 0; j < width / 2; j++) {
      const tl = data[inIdx++];
      const tr = data[inIdx++];
      const bl = data[inIdx + step - 2];
      const br = data[inIdx + step - 1];

      const ${tl} = tl;
      const ${tr} = tr;
      const ${bl} = bl;
      const ${br} = br;

      // Top row
      output[outTopIdx++] = r;
      output[outTopIdx++] = g0;
      output[outTopIdx++] = b;
      output[outTopIdx++] = 255;

      output[outTopIdx++] = r;
      output[outTopIdx++] = g0;
      output[outTopIdx++] = b;
      output[outTopIdx++] = 255;

      // Bottom row
      output[outBottomIdx++] = r;
      output[outBottomIdx++] = g1;
      output[outBottomIdx++] = b;
      output[outBottomIdx++] = 255;

      output[outBottomIdx++] = r;
      output[outBottomIdx++] = g1;
      output[outBottomIdx++] = b;
      output[outBottomIdx++] = 255;
    }
  }`,
  ) as ReturnType<typeof makeSpecializedDecodeBayer>;
}

export const decodeBayerRGGB8 = makeSpecializedDecodeBayer("r", "g0", "g1", "b");
export const decodeBayerBGGR8 = makeSpecializedDecodeBayer("b", "g0", "g1", "r");
export const decodeBayerGBRG8 = makeSpecializedDecodeBayer("g0", "b", "r", "g1");
export const decodeBayerGRBG8 = makeSpecializedDecodeBayer("g0", "r", "b", "g1");
