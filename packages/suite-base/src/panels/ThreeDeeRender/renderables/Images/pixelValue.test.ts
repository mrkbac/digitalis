/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { readColorPixel, readNumberPixel } from "./pixelValue";

function image(encoding: string, data: Uint8Array, step: number, extra = {}) {
  return {
    header: { frame_id: "", stamp: { sec: 0, nsec: 0 } },
    encoding,
    data,
    step,
    width: 2,
    height: 2,
    is_bigendian: false,
    ...extra,
  };
}

describe("readNumberPixel", () => {
  it("reads 8-bit values and skips row padding", () => {
    const data = new Uint8Array([1, 2, 0, 3, 4, 0]);
    expect(readNumberPixel(image("mono8", data, 3), 1, 1)).toEqual({
      type: "number",
      encoding: "mono8",
      value: 4,
    });
    expect(readNumberPixel(image("8UC1", data, 3), 0, 1)?.value).toBe(3);
  });

  it("reads 16-bit values in the image's byte order, also from an unaligned buffer", () => {
    const data = new Uint8Array([9, 0, 0, 0, 0, 0, 0, 0x01, 0x02]).subarray(1);
    expect(readNumberPixel(image("16UC1", data, 4), 1, 1)?.value).toBe(0x0201);
    expect(readNumberPixel(image("mono16", data, 4, { is_bigendian: true }), 1, 1)?.value).toBe(
      0x0102,
    );
  });

  it("reads floats and keeps NaN, which means no measurement", () => {
    const data = new Uint8Array(new Float32Array([1.5, NaN, -2, 100]).buffer);
    expect(readNumberPixel(image("32FC1", data, 8), 0, 1)?.value).toBe(-2);
    expect(readNumberPixel(image("32FC1", data, 8), 1, 0)?.value).toBeNaN();
  });

  it("has no value for pixels missing from cut-off data", () => {
    expect(readNumberPixel(image("mono8", new Uint8Array([7]), 2), 0, 0)?.value).toBe(7);
    expect(readNumberPixel(image("mono8", new Uint8Array([7]), 2), 1, 1)).toBeUndefined();
    expect(readNumberPixel(image("16UC1", new Uint8Array(3), 4), 1, 0)).toBeUndefined();
    expect(readNumberPixel(image("32FC1", new Uint8Array(15), 8), 1, 1)).toBeUndefined();
  });

  it("leaves color encodings to the decoded image", () => {
    expect(readNumberPixel(image("rgb8", new Uint8Array(12), 6), 0, 0)).toBeUndefined();
    expect(readNumberPixel(image("bayer_rggb8", new Uint8Array(4), 2), 0, 0)).toBeUndefined();
  });
});

describe("readColorPixel", () => {
  it("reads the color of a decoded raw image", () => {
    const decoded = new ImageData(2, 2);
    decoded.data.set([10, 20, 30, 255], (1 * 2 + 0) * 4);
    expect(readColorPixel(decoded, 0, 1)).toEqual({ type: "color", r: 10, g: 20, b: 30 });
  });
});
