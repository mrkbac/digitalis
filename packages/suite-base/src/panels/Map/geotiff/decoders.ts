// SPDX-License-Identifier: MPL-2.0

import { addDecoder, BaseDecoder, type GeoTIFF, getDecoder } from "geotiff";

const LZW = 5;
export const JPEG = 7;
const DEFLATE = [8, 32946];

const CLEAR = 256;
const END = 257;

/** TIFF's LZW. `sizeHint` is the expected size of the result. */
export function decodeLzw(input: Uint8Array, sizeHint: number): Uint8Array<ArrayBuffer> {
  let output = new Uint8Array(sizeHint);
  // Each code stands for bytes that are in the output already: those of the code before it, plus
  // the byte that follows them
  const starts = new Uint32Array(4097);
  const lengths = new Uint32Array(4097);
  let size = 0;
  let nextCode = CLEAR + 2;
  let bits = 9;
  let previousStart = 0;
  let previousLength = 0;
  let buffer = 0;
  let available = 0;
  let at = 0;
  for (;;) {
    while (available < bits && at < input.length) {
      buffer = ((buffer << 8) | input[at++]!) & 0xffffff;
      available += 8;
    }
    if (available < bits) {
      break; // Some writers leave out the end code
    }
    available -= bits;
    const code = (buffer >>> available) & ((1 << bits) - 1);
    if (code === END) {
      break;
    }
    if (code === CLEAR) {
      nextCode = CLEAR + 2;
      bits = 9;
      previousLength = 0;
      continue;
    }
    if (previousLength > 0 && nextCode < 4096) {
      starts[nextCode] = previousStart;
      lengths[nextCode] = previousLength + 1;
      nextCode++;
    }
    const isLiteral = code < CLEAR;
    if (!isLiteral && code >= nextCode) {
      throw new Error("Damaged LZW data");
    }
    const length = isLiteral ? 1 : lengths[code]!;
    if (size + length > output.length) {
      const larger = new Uint8Array(Math.max(output.length * 2, size + length));
      larger.set(output);
      output = larger;
    }
    previousStart = size;
    previousLength = length;
    if (isLiteral) {
      output[size++] = code;
    } else {
      // Byte by byte: the last byte may be one that this loop writes
      for (let from = starts[code]!, end = size + length; size < end; ) {
        output[size++] = output[from++]!;
      }
    }
    // The width grows one code early
    if (nextCode + 1 >= 1 << bits && bits < 12) {
      bits++;
    }
  }
  return size === output.length ? output : output.slice(0, size);
}

/** Size of a decoded strip or tile. The last strip of an image can be shorter. */
function decodedBytes(
  parameters: ConstructorParameters<typeof BaseDecoder>[0],
  compressedBytes: number,
): number {
  const { tileWidth, tileHeight, bitsPerSample, planarConfiguration } = parameters;
  const bits = Array.from(bitsPerSample as ArrayLike<number>);
  const pixelBits = planarConfiguration === 2 ? bits[0]! : bits.reduce((a, b) => a + b, 0);
  const bytes = Math.ceil((tileWidth * pixelBits) / 8) * tileHeight;
  // Neither LZW nor deflate shrinks data by more than about 1:1500, so don't trust larger sizes
  return Math.min(bytes, compressedBytes * 1500);
}

/** Undo TIFF's horizontal predictor for 8-bit samples: each is stored as the change to the last. */
export function undoPredictor8(data: Uint8Array, rowSamples: number, step: number): void {
  for (let start = 0; start < data.length; start += rowSamples) {
    const end = Math.min(start + rowSamples, data.length);
    if (step === 3) {
      let a = 0;
      let b = 0;
      let c = 0;
      for (let i = start; i + 2 < end; i += 3) {
        data[i] = a = (a + data[i]!) & 255;
        data[i + 1] = b = (b + data[i + 1]!) & 255;
        data[i + 2] = c = (c + data[i + 2]!) & 255;
      }
      continue;
    }
    for (let i = start + step; i < end; i++) {
      data[i] = data[i]! + data[i - step]!;
    }
  }
}

abstract class FastDecoder extends BaseDecoder {
  public override async decode(buffer: ArrayBuffer): Promise<ArrayBufferLike> {
    const { predictor, tileWidth, bitsPerSample, planarConfiguration } = this.parameters;
    const bits = Array.from(bitsPerSample as ArrayLike<number>);
    if (predictor !== 2 || bits.some((b) => b !== 8)) {
      return await super.decode(buffer);
    }
    const decoded = await this.decodeBlock(buffer);
    const step = planarConfiguration === 2 ? 1 : bits.length;
    undoPredictor8(new Uint8Array(decoded), tileWidth * step, step);
    return decoded;
  }
}

class LzwDecoder extends FastDecoder {
  public override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    const size = decodedBytes(this.parameters, buffer.byteLength);
    return decodeLzw(new Uint8Array(buffer), size).buffer;
  }
}

/** Inflate zlib data with the browser's decoder, which is 2 to 3 times faster than pako. */
export async function inflateNatively(
  data: BufferSource,
  sizeHint: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  // Errors arrive through the reader too
  writer.write(data).catch(() => {});
  writer.close().catch(() => {});
  let output = new Uint8Array(sizeHint);
  let size = 0;
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return size === output.length ? output : output.slice(0, size);
    }
    if (size + value.length > output.length) {
      const larger = new Uint8Array(Math.max(output.length * 2, size + value.length));
      larger.set(output.subarray(0, size));
      output = larger;
    }
    output.set(value, size);
    size += value.length;
  }
}

/** Reverse the bytes of each sample, in place. */
export function swapBytes(buffer: ArrayBuffer, bytesPerSample: number): void {
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i + bytesPerSample <= bytes.length; i += bytesPerSample) {
    for (let left = i, right = i + bytesPerSample - 1; left < right; left++, right--) {
      const byte = bytes[left]!;
      bytes[left] = bytes[right]!;
      bytes[right] = byte;
    }
  }
}

/** Undoes the predictor of data that is decompressed already. */
class PredictorDecoder extends BaseDecoder {
  public override decodeBlock(buffer: ArrayBuffer): ArrayBuffer {
    return buffer;
  }
}

type DecoderParameters = Parameters<typeof getDecoder>[1];
export type TiffDecoder = { decode: (data: ArrayBuffer) => Promise<ArrayBufferLike> };

/** A decoder that returns samples in the byte order of the file. */
export async function tiffDecoder({
  compression,
  parameters,
  littleEndian,
}: {
  compression: number;
  parameters: DecoderParameters;
  littleEndian: boolean;
}): Promise<TiffDecoder> {
  const { predictor } = parameters;
  const bytesPerSample = Array.from(parameters.bitsPerSample as ArrayLike<number>)[0]! / 8;
  if (littleEndian || bytesPerSample <= 1 || (predictor !== 2 && predictor !== 3)) {
    return await getDecoder(compression, parameters);
  }
  // geotiff 3.0.5 adds up the differences as if they were little-endian
  const decompressor = await getDecoder(compression, { ...parameters, predictor: 1 });
  const undoPredictor = new PredictorDecoder(parameters);
  return {
    decode: async (data) => {
      const decoded = (await decompressor.decode(data)) as ArrayBuffer;
      if (predictor === 2) {
        swapBytes(decoded, bytesPerSample);
      }
      // Predictor 3, for floats, always starts with the high bytes
      await undoPredictor.decode(decoded);
      swapBytes(decoded, bytesPerSample);
      return decoded;
    },
  };
}

/** Make geotiff read big-endian files right. Call it before getting the first image. */
export function fixBigEndian(tiff: GeoTIFF): void {
  if (!tiff.littleEndian) {
    // geotiff 3.0.5 reads arrays that it loads on demand (strip offsets, palettes) as little-endian
    tiff.parser.eager = true;
  }
}

let registration: Promise<void> | undefined;

/**
 * Replace decoders that geotiff comes with by faster ones. Never fails: a decoder that can't be
 * replaced stays as it is, and the next call tries again.
 */
export async function registerFastDecoders(): Promise<void> {
  registration ??= (async () => {
    addDecoder(LZW, async () => LzwDecoder);
    await registerNativeDeflate();
  })().catch(() => {
    registration = undefined;
  });
  await registration;
}

async function registerNativeDeflate(): Promise<void> {
  // Loads geotiff's decoder over the network, so this can fail
  const inflate = await getDecoder(DEFLATE[0]!, {} as ConstructorParameters<typeof BaseDecoder>[0]);
  class NativeDeflateDecoder extends FastDecoder {
    public override async decodeBlock(buffer: ArrayBuffer): Promise<ArrayBufferLike> {
      try {
        const size = decodedBytes(this.parameters, buffer.byteLength);
        return (await inflateNatively(buffer, size)).buffer;
      } catch {
        // The browser rejects data with extra bytes at the end; pako doesn't
        return await inflate.decodeBlock(buffer);
      }
    }
  }
  addDecoder(DEFLATE, async () => NativeDeflateDecoder);
}

/** The JPEG with the tables that TIFF stores once for all tiles, and its color space. */
export function completeJpeg(
  data: Uint8Array,
  tables: Uint8Array | undefined,
  colorSpace: "rgb" | "ycbcr",
): Uint8Array[] {
  // Adobe's marker: without it, decoders guess whether the colors are RGB or YCbCr
  const adobe = new Uint8Array(16);
  adobe.set([
    0xff,
    0xee,
    0,
    14,
    0x41,
    0x64,
    0x6f,
    0x62,
    0x65,
    0,
    100,
    0,
    0,
    0,
    0,
    colorSpace === "ycbcr" ? 1 : 0,
  ]);
  const start = data.subarray(0, 2);
  // Both are complete streams, from a start marker (2 bytes) to an end marker (2 bytes)
  return [
    start,
    adobe,
    tables?.subarray(2, tables.length - 2) ?? new Uint8Array(0),
    data.subarray(2),
  ];
}

/** Whether a JPEG has EXIF data before its pixels. */
export function hasExif(jpeg: Uint8Array): boolean {
  const APP1 = 0xe1;
  const START_OF_SCAN = 0xda;
  // Segments: 0xff, type, length (2 bytes, with themselves)
  for (let at = 2; at + 3 < jpeg.length && jpeg[at] === 0xff; ) {
    const type = jpeg[at + 1]!;
    if (type === 0xff) {
      at++; // Padding
      continue;
    }
    if (type === APP1 || type === START_OF_SCAN) {
      return type === APP1;
    }
    at += 2 + jpeg[at + 2]! * 256 + jpeg[at + 3]!;
  }
  return false;
}

/** Decode a color JPEG with the browser's decoder. Returns RGBA. */
export async function decodeJpegNatively(
  data: ArrayBuffer,
  tables: Uint8Array | undefined,
  colorSpace: "rgb" | "ycbcr",
): Promise<ImageData> {
  const jpeg = new Uint8Array(data);
  if (hasExif(jpeg) || (tables && hasExif(tables))) {
    // Browsers would rotate the pixels as the EXIF data says, which TIFF doesn't
    throw new Error("JPEG with EXIF data");
  }
  const parts = completeJpeg(jpeg, tables, colorSpace) as BlobPart[];
  const bitmap = await createImageBitmap(new Blob(parts, { type: "image/jpeg" }), {
    colorSpaceConversion: "none",
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
