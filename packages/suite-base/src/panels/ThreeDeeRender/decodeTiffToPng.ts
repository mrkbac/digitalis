// SPDX-License-Identifier: MPL-2.0

import { fromArrayBuffer, type Pool } from "geotiff";

import {
  fixBigEndian,
  registerFastDecoders,
  swapBytes,
  tiffDecoder,
} from "@digitalis/suite-base/panels/Map/geotiff/decoders";

/** TIFF PhotometricInterpretation */
const WHITE_IS_ZERO = 0;
const BLACK_IS_ZERO = 1;
const RGB = 2;
const PALETTE = 3;
const CMYK = 5;
const YCBCR = 6;

const BITS_PER_SAMPLE = 258;

/** TIFF SampleFormat */
const UNSIGNED = 1;
const FLOAT = 3;

/** TIFF ExtraSamples */
const PREMULTIPLIED_ALPHA = 1;

export type RgbaImage = {
  width: number;
  height: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
};

/** Decode the first image of a TIFF. */
export async function decodeTiff(data: Uint8Array): Promise<RgbaImage> {
  await registerFastDecoders();
  const tiff = await fromArrayBuffer(data.slice().buffer);
  fixBigEndian(tiff);
  const image = await tiff.getImage(0);
  const directory = image.fileDirectory;
  const photometric = Number(directory.getValue("PhotometricInterpretation"));
  if (!directory.hasTag("BitsPerSample")) {
    // Black and white files can leave the tag out: the default is 1 bit, but geotiff needs a value
    directory.actualizedFields.set(BITS_PER_SAMPLE, [1]);
  }
  const sampleFormat = image.getSampleFormat();
  if (sampleFormat !== UNSIGNED && sampleFormat !== FLOAT) {
    throw new Error(`Unsupported TIFF sample format ${sampleFormat}`);
  }

  const width = image.getWidth();
  const height = image.getHeight();
  const channels = image.getSamplesPerPixel();
  const bits = image.getBitsPerSample(0);
  if (bits % 8 !== 0 && channels > 1 && image.planarConfiguration !== 2) {
    // geotiff looks for them in the wrong places
    throw new Error(`Unsupported TIFF with ${channels} interleaved bands of ${bits} bits`);
  }
  // The "pool" is geotiff's way to pass our own decoder
  const pool: Pick<Pool, "bindParameters"> = {
    bindParameters: (compression, parameters) => {
      const decoder = tiffDecoder({
        compression,
        // The tag itself may say 2^32-1 rows, for a single strip
        parameters: { ...parameters, tileHeight: image.getTileHeight() },
        littleEndian: tiff.littleEndian,
      });
      return { decode: async (block) => await (await decoder).decode(block as ArrayBuffer) };
    },
  };
  const samples = await image.readRasters({ interleave: true, pool: pool as Pool });
  if (!tiff.littleEndian && bits > 8 && bits % 8 !== 0) {
    // geotiff unpacks these in the byte order of the computer, then reads them in that of the file
    swapBytes(samples.buffer as ArrayBuffer, samples.BYTES_PER_ELEMENT);
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  // Brings samples to 0-255; floats are 0-1
  const scale = sampleFormat === FLOAT ? 255 : 255 / (2 ** bits - 1);

  switch (photometric) {
    case WHITE_IS_ZERO:
    case BLACK_IS_ZERO:
      for (let from = 0, to = 0; to < rgba.length; from += channels, to += 4) {
        const value = samples[from]! * scale;
        const gray = photometric === WHITE_IS_ZERO ? 255 - value : value;
        rgba[to] = rgba[to + 1] = rgba[to + 2] = gray;
        rgba[to + 3] = channels === 2 ? samples[from + 1]! * scale : 255;
      }
      break;
    case RGB:
      for (let from = 0, to = 0; to < rgba.length; from += channels, to += 4) {
        rgba[to] = samples[from]! * scale;
        rgba[to + 1] = samples[from + 1]! * scale;
        rgba[to + 2] = samples[from + 2]! * scale;
        rgba[to + 3] = channels === 4 ? samples[from + 3]! * scale : 255;
      }
      break;
    case PALETTE: {
      const colorMap = await directory.loadValue("ColorMap");
      if (!colorMap) {
        throw new Error("TIFF palette is missing");
      }
      const colors = colorMap.length / 3;
      for (let from = 0, to = 0; to < rgba.length; from += channels, to += 4) {
        const index = samples[from]!;
        rgba[to] = colorMap[index]! >> 8;
        rgba[to + 1] = colorMap[index + colors]! >> 8;
        rgba[to + 2] = colorMap[index + 2 * colors]! >> 8;
        rgba[to + 3] = 255;
      }
      break;
    }
    case CMYK:
      for (let from = 0, to = 0; to < rgba.length; from += channels, to += 4) {
        const light = 1 - (samples[from + 3]! * scale) / 255;
        rgba[to] = (255 - samples[from]! * scale) * light;
        rgba[to + 1] = (255 - samples[from + 1]! * scale) * light;
        rgba[to + 2] = (255 - samples[from + 2]! * scale) * light;
        rgba[to + 3] = channels === 5 ? samples[from + 4]! * scale : 255;
      }
      break;
    case YCBCR:
      for (let from = 0, to = 0; to < rgba.length; from += channels, to += 4) {
        const luma = samples[from]!;
        const cb = samples[from + 1]! - 128;
        const cr = samples[from + 2]! - 128;
        rgba[to] = luma + 1.402 * cr;
        rgba[to + 1] = luma - 0.34414 * cb - 0.71414 * cr;
        rgba[to + 2] = luma + 1.772 * cb;
        rgba[to + 3] = 255;
      }
      break;
    default:
      throw new Error(`Unsupported TIFF color space ${photometric}`);
  }
  // Not for ink (inverted gray, CMYK): there the ink was multiplied, not the light
  const isLight = photometric === RGB || photometric === BLACK_IS_ZERO;
  if (isLight && directory.getValue("ExtraSamples")?.[0] === PREMULTIPLIED_ALPHA) {
    for (let i = 0; i < rgba.length; i += 4) {
      const alpha = rgba[i + 3]!;
      if (alpha > 0) {
        rgba[i] = (rgba[i]! * 255) / alpha;
        rgba[i + 1] = (rgba[i + 1]! * 255) / alpha;
        rgba[i + 2] = (rgba[i + 2]! * 255) / alpha;
      }
    }
  }
  return { width, height, rgba };
}

// Kept apart from tiffToPng.ts: if the worker imported the module that starts it, the worker chunk
// and the page chunk would depend on each other ("Circular dependency between chunks with runtime").
/** Decode the first image of a TIFF and encode it as PNG. Called inside the worker. */
export async function decodeTiffToPng(data: Uint8Array): Promise<Blob> {
  const { width, height, rgba } = await decodeTiff(data);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("2D canvas unavailable for TIFF conversion");
  }
  context.putImageData(new ImageData(rgba, width, height), 0, 0);
  return await canvas.convertToBlob({ type: "image/png" });
}
