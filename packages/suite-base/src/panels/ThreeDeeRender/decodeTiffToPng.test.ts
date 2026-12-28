// SPDX-License-Identifier: MPL-2.0

import { addDecoder, BaseDecoder } from "geotiff";

import { type TestImage, writeTiff } from "@digitalis/suite-base/panels/Map/geotiff/testTiff";

import { decodeTiff } from "./decodeTiffToPng";

const GEO = { epsg: 4326, x: 0, y: 0, pixelSize: 1 };

/** Decode an image of one row, given as the samples of each pixel. */
async function decodeRow(
  pixels: number[][],
  options: Partial<TestImage> & { littleEndian?: boolean } = {},
): Promise<number[]> {
  const { littleEndian = true, ...image } = options;
  const file = writeTiff(
    [
      {
        width: pixels.length,
        height: 1,
        bands: pixels[0]!.length,
        sample: (x, _y, band) => pixels[x]![band]!,
        ...image,
      },
    ],
    { ...GEO, littleEndian },
  );
  const { width, height, rgba } = await decodeTiff(new Uint8Array(file));
  expect([width, height]).toEqual([pixels.length, 1]);
  return Array.from(rgba);
}

const fromBase64 = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

describe("decodeTiff", () => {
  it("reads RGB and RGBA, with bands stored together or separately", async () => {
    const opaque = [10, 20, 30, 255, 40, 50, 60, 255];
    const rgb = [
      [10, 20, 30],
      [40, 50, 60],
    ];
    expect(await decodeRow(rgb)).toEqual(opaque);
    expect(await decodeRow(rgb, { isPlanar: true })).toEqual(opaque);
    expect(await decodeRow([[10, 20, 30, 40]])).toEqual([10, 20, 30, 40]);
  });

  it("scales 16-bit and float samples to 8 bits", async () => {
    const pixel = [0, 51 * 257, 65535];
    expect(await decodeRow([pixel], { bits: 16 })).toEqual([0, 51, 255, 255]);
    expect(await decodeRow([pixel], { bits: 16, littleEndian: false })).toEqual([0, 51, 255, 255]);
    expect(await decodeRow([[0, 0.2, 1]], { bits: 32, isFloat: true })).toEqual([0, 51, 255, 255]);
  });

  it("limits an endless strip to the height of the image", async () => {
    // Decoders allocate their output for this many rows
    const heights: number[] = [];
    class TestDecoder extends BaseDecoder {
      public override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
        heights.push(this.parameters.tileHeight);
        return buffer;
      }
    }
    const compression = 65000;
    addDecoder(compression, async () => TestDecoder);
    const pixels = await decodeRow([[7]], { rowsPerStrip: 2 ** 32 - 1, compression });
    expect(pixels).toEqual([7, 7, 7, 255]);
    expect(heights).toEqual([1]);
  });

  it("undoes the predictor of 16-bit samples, in either byte order", async () => {
    // Differences of 1000 (0x03e8) and 60000; the sum carries from the low to the high byte
    const differences = [[1000], [1000], [60000]];
    for (const littleEndian of [true, false]) {
      const options = { bits: 16 as const, predictor: 2, littleEndian };
      const rgba = await decodeRow(differences, options);
      expect(rgba.filter((_value, i) => i % 4 === 0)).toEqual([4, 8, 241]);
    }
  });

  it("reads gray, inverted gray and gray with alpha", async () => {
    expect(await decodeRow([[0], [255]])).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    expect(await decodeRow([[0], [200]], { photometric: 0 })).toEqual([
      255, 255, 255, 255, 55, 55, 55, 255,
    ]);
    expect(await decodeRow([[65535]], { photometric: 0, bits: 16 })).toEqual([0, 0, 0, 255]);
    expect(await decodeRow([[90, 128]])).toEqual([90, 90, 90, 128]);
  });

  it("reads packed 12-bit samples, in either byte order", async () => {
    for (const littleEndian of [true, false]) {
      // Two pixels in three bytes: 0x333 and 0xfff
      const bytes = [0x33, 0x3f, 0xff];
      const file = writeTiff([{ width: 3, height: 1, sample: (x) => bytes[x]! }], {
        ...GEO,
        littleEndian,
      });
      const view = new DataView(file);
      const tags = view.getUint32(4, littleEndian) + 2;
      view.setUint32(tags + 12 + 8, 2, littleEndian); // ImageWidth
      view.setUint16(tags + 3 * 12 + 8, 12, littleEndian); // BitsPerSample
      const { rgba } = await decodeTiff(new Uint8Array(file));
      expect(Array.from(rgba)).toEqual([51, 51, 51, 255, 255, 255, 255, 255]);
    }
  });

  it("divides colors by the alpha they were multiplied with", async () => {
    const pixels = [
      [50, 100, 0, 128],
      [0, 0, 0, 0],
    ];
    expect(await decodeRow(pixels, { extraSamples: [1] })).toEqual([100, 199, 0, 128, 0, 0, 0, 0]);
    // Inverted gray, where the ink was multiplied
    expect(await decodeRow([[128, 128]], { photometric: 0, extraSamples: [1] })).toEqual([
      127, 127, 127, 128,
    ]);
    // Separate alpha, and files that don't say what the band is
    for (const extraSamples of [[2], [0]]) {
      expect(await decodeRow(pixels, { extraSamples })).toEqual(pixels.flat());
    }
  });

  it("converts CMYK and YCbCr", async () => {
    expect(await decodeRow([[0, 255, 55, 0]], { photometric: 5 })).toEqual([255, 0, 200, 255]);
    expect(await decodeRow([[0, 0, 0, 255]], { photometric: 5 })).toEqual([0, 0, 0, 255]);
    expect(await decodeRow([[0, 255, 55, 0, 99]], { photometric: 5 })).toEqual([255, 0, 200, 99]);
    // Pure red in JPEG's YCbCr
    const [red, green, blue] = await decodeRow([[76, 85, 255]], { photometric: 6 });
    expect(red).toBeGreaterThan(250);
    expect(green).toBeLessThan(5);
    expect(blue).toBeLessThan(5);
  });

  it("reads palettes, in either byte order", async () => {
    // 256 reds, greens and blues; index 7 is (1, 2, 3)
    const colorMap = Array.from({ length: 768 }, (_unused, i) =>
      i % 256 === 7 ? (Math.floor(i / 256) + 1) * 256 : 0,
    );
    for (const littleEndian of [true, false]) {
      expect(await decodeRow([[7], [0]], { photometric: 3, colorMap, littleEndian })).toEqual([
        1, 2, 3, 255, 0, 0, 0, 255,
      ]);
    }
  });

  it("reads files with many strips, in either byte order", async () => {
    for (const littleEndian of [true, false]) {
      const file = writeTiff([{ width: 1, height: 200, rowsPerStrip: 1, sample: (_x, y) => y }], {
        ...GEO,
        littleEndian,
      });
      const { rgba } = await decodeTiff(new Uint8Array(file));
      expect(Array.from(rgba).filter((_value, i) => i % 4 === 0)).toEqual(
        Array.from({ length: 200 }, (_unused, y) => y),
      );
    }
  });

  it("reads black and white files that don't state their bits per sample", async () => {
    // Written by Pillow: white, black, white / black, white, white
    const file = fromBase64(
      "SUkqAAgAAAAIAAABBAABAAAAAwAAAAEBBAABAAAAAgAAAAMBAwABAAAAAQAAAAYBAwABAAAAAQAAABEBBAABAAAAbgAAABYBBAABAAAAAgAAABcBBAABAAAAAgAAABwBAwABAAAAAQAAAAAAAACgYA==",
    );
    const { width, height, rgba } = await decodeTiff(file);
    expect([width, height]).toEqual([3, 2]);
    expect(Array.from(rgba).filter((_value, i) => i % 4 === 0)).toEqual([255, 0, 255, 0, 255, 255]);
  });

  it("reads the colors of a JPEG-compressed file", async () => {
    // Written by libtiff: 8 x 8 pixels of (200, 60, 20)
    const file = fromBase64(
      "SUkqADYAAAD/2P/AABEIAAgACANSEQBHEQBCEQD/2gAMA1IARwBCAAA/AP0gr876/E+v/9kACwAAAQMAAQAAAAgAAAABAQMAAQAAAAgAAAACAQMAAwAAAMAAAAADAQMAAQAAAAcAAAAGAQMAAQAAAAIAAAARAQQAAQAAAAgAAAAVAQMAAQAAAAMAAAAWAQMAAQAAAAgAAAAXAQQAAQAAAC0AAAAcAQMAAQAAAAEAAABbAQcAIQEAAMYAAAAAAAAACAAIAAgA/9j/2wBDAAIBAQEBAQIBAQECAgICAgQDAgICAgUEBAMEBgUGBgYFBgYGBwkIBgcJBwYGCAsICQoKCgoKBggLDAsKDAkKCgr/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/2Q==",
    );
    const { rgba } = await decodeTiff(file);
    expect(rgba).toHaveLength(8 * 8 * 4);
    [200, 60, 20, 255].forEach((expected, i) => {
      expect(Math.abs(rgba[i]! - expected)).toBeLessThanOrEqual(3);
    });
  });

  it("reports compressions and color spaces it can't read", async () => {
    await expect(decodeRow([[1]], { compression: 4 })).rejects.toThrow("compression");
    await expect(decodeRow([[1, 2, 3]], { photometric: 8 })).rejects.toThrow("color space 8");

    const packed = writeTiff([{ width: 3, height: 1, bands: 3, sample: () => 0 }], GEO);
    const view = new DataView(packed);
    const bitsPerSample = view.getUint32(view.getUint32(4, true) + 2 + 3 * 12 + 8, true);
    for (let band = 0; band < 3; band++) {
      view.setUint16(bitsPerSample + band * 2, 12, true);
    }
    await expect(decodeTiff(new Uint8Array(packed))).rejects.toThrow("3 interleaved bands of 12");
  });

  it("doesn't follow a list of images that points back to itself", async () => {
    const file = writeTiff([{ width: 1, height: 1, sample: () => 7 }], GEO);
    const view = new DataView(file);
    const directory = view.getUint32(4, true);
    view.setUint32(directory + 2 + view.getUint16(directory, true) * 12, directory, true);
    const { rgba } = await decodeTiff(new Uint8Array(file));
    expect(Array.from(rgba)).toEqual([7, 7, 7, 255]);
  });
});
