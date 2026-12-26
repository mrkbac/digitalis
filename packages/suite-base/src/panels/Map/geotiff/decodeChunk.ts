// SPDX-License-Identifier: MPL-2.0

import { getDecoder } from "geotiff";

import { decodeJpegNatively, JPEG } from "./decoders";

/** Pixels ready to draw: colors, or single-band values (elevation, ...) with NaN for "no data". */
export type Raster = { width: number; height: number } & (
  | { rgba: Uint8ClampedArray<ArrayBuffer> }
  | { values: Float32Array<ArrayBuffer> }
);

/** How the file's samples become a picture. */
export type ColorModel =
  | { kind: "rgb"; hasAlpha: boolean }
  | { kind: "ycbcr" }
  | { kind: "palette"; colorMap: ArrayLike<number> }
  | { kind: "gray" };

/** Everything about an image that decoding its strips or tiles needs. */
export type ChunkFormat = {
  compression: number;
  decoderParameters: Parameters<typeof getDecoder>[1];
  /** Pixels per row of a strip or tile. */
  blockWidth: number;
  /** Samples per pixel within a strip or tile (1 when bands are stored separately). */
  blockSamples: number;
  bitsPerSample: number;
  /** TIFF SampleFormat: 1 unsigned, 2 signed, 3 float. */
  sampleFormat: number;
  littleEndian: boolean;
  color: ColorModel;
  noData: number | undefined;
};

/** One strip or tile. */
export type Block = {
  /** First image row. */
  y: number;
  rows: number;
  /** Compressed bytes: one entry, or one per band when bands are stored separately. */
  planes: ArrayBuffer[];
};

/**
 * A tile, or a run of strips, to decode and shrink by averaging `factor` x `factor` pixels. The
 * result covers the pixels ("cells") of the shrunk image whose center is in the chunk, so chunks
 * never overlap. Rows without a block are skipped: a cell averages the rows it has.
 */
export type DecodeJob = {
  format: ChunkFormat;
  blocks: Block[];
  /** Image column of the blocks' first pixel. */
  blockX: number;
  /** The chunk's pixels in the image. */
  x: number;
  y: number;
  width: number;
  height: number;
  factor: number;
};

export type DecodedChunk = {
  raster: Raster;
  /** Position in the shrunk image. */
  x: number;
  y: number;
  /** Range of single-band values before averaging. */
  min: number;
  max: number;
};

/** Cells are averaged from at most this many columns and rows. */
const MAX_SAMPLES_PER_SIDE = 4;

/** First cell whose center pixel is at or after `pixel`. */
export function firstCell(pixel: number, factor: number): number {
  return Math.floor((pixel - Math.floor(factor / 2) + factor - 1) / factor);
}

type Samples = ArrayLike<number>;

function swapBytes(buffer: ArrayBuffer, bytesPerSample: number): void {
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i + bytesPerSample <= bytes.length; i += bytesPerSample) {
    for (let left = i, right = i + bytesPerSample - 1; left < right; left++, right--) {
      const byte = bytes[left]!;
      bytes[left] = bytes[right]!;
      bytes[right] = byte;
    }
  }
}

/** Expand samples that aren't whole bytes (1, 2, 4, 12 bits, ...); rows start at a byte. */
function unpackBits(buffer: ArrayBuffer, bits: number, samplesPerRow: number): Uint32Array {
  const bytes = new Uint8Array(buffer);
  const rowBytes = Math.ceil((samplesPerRow * bits) / 8);
  const rows = Math.floor(bytes.length / rowBytes);
  const result = new Uint32Array(rows * samplesPerRow);
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < samplesPerRow; i++) {
      let value = 0;
      for (let bit = i * bits; bit < (i + 1) * bits; bit++) {
        value = value * 2 + ((bytes[row * rowBytes + (bit >> 3)]! >> (7 - (bit & 7))) & 1);
      }
      result[row * samplesPerRow + i] = value;
    }
  }
  return result;
}

function toSamples(buffer: ArrayBuffer, format: ChunkFormat): Samples {
  const { bitsPerSample: bits, sampleFormat, blockWidth, blockSamples, littleEndian } = format;
  if (bits % 8 !== 0) {
    if (sampleFormat !== 1) {
      throw new Error(`Unsupported GeoTIFF samples of ${bits} bits`);
    }
    return unpackBits(buffer, bits, blockWidth * blockSamples);
  }
  const bytesPerSample = bits / 8;
  if (!littleEndian && bytesPerSample > 1) {
    swapBytes(buffer, bytesPerSample);
  }
  const count = Math.floor(buffer.byteLength / bytesPerSample);
  switch (`${sampleFormat}:${bits}`) {
    case "1:8":
      return new Uint8Array(buffer, 0, count);
    case "1:16":
      return new Uint16Array(buffer, 0, count);
    case "1:32":
      return new Uint32Array(buffer, 0, count);
    case "2:8":
      return new Int8Array(buffer, 0, count);
    case "2:16":
      return new Int16Array(buffer, 0, count);
    case "2:32":
      return new Int32Array(buffer, 0, count);
    case "3:16":
      return new Float16Array(buffer, 0, count);
    case "3:32":
      return new Float32Array(buffer, 0, count);
    case "3:64":
      return new Float64Array(buffer, 0, count);
    default:
      throw new Error(`Unsupported GeoTIFF samples of ${bits} bits (format ${sampleFormat})`);
  }
}

/** The browser decodes color JPEGs, unless it can't, e.g. outside a browser. */
async function decodeJpegs(job: DecodeJob): Promise<DecodeJob | undefined> {
  const { format, blocks } = job;
  const { color, compression, blockSamples, bitsPerSample } = format;
  const isColor = color.kind === "rgb" || color.kind === "ycbcr";
  if (
    compression !== JPEG ||
    !isColor ||
    blockSamples !== 3 ||
    bitsPerSample !== 8 ||
    typeof OffscreenCanvas === "undefined"
  ) {
    return undefined;
  }
  const { JPEGTables } = format.decoderParameters as { JPEGTables?: Uint8Array };
  try {
    const images = await Promise.all(
      blocks.map(
        async ({ planes }) => await decodeJpegNatively(planes[0]!, JPEGTables, color.kind),
      ),
    );
    return {
      ...job,
      format: {
        ...format,
        compression: 1,
        decoderParameters: { ...format.decoderParameters, predictor: 1 },
        blockSamples: 4,
        color: { kind: "rgb", hasAlpha: false },
      },
      blocks: blocks.map((block, i) => ({ ...block, planes: [images[i]!.data.buffer] })),
    };
  } catch {
    return undefined;
  }
}

/** Decode a chunk and shrink it. */
export async function decodeChunk(compressedJob: DecodeJob): Promise<DecodedChunk> {
  const job = (await decodeJpegs(compressedJob)) ?? compressedJob;
  const { format, factor } = job;
  const { color, noData, blockWidth, blockSamples } = format;
  const x0 = firstCell(job.x, factor);
  const y0 = firstCell(job.y, factor);
  const width = firstCell(job.x + job.width, factor) - x0;
  const height = firstCell(job.y + job.height, factor) - y0;
  // Pixels of the block row that belong to a cell of this chunk
  const fromX = Math.max(job.x, x0 * factor);
  const toX = Math.min(job.x + job.width, (x0 + width) * factor);
  const cellCount = Math.max(0, width) * Math.max(0, height);

  const isGray = color.kind === "gray";
  const values = new Float32Array(isGray ? cellCount : 0);
  const rgba = new Uint8ClampedArray(isGray ? 0 : cellCount * 4);
  // The most common case, 8-bit RGB without shrinking, is copied pixel by pixel (little-endian)
  const pixels32 = new Uint32Array(rgba.buffer);
  const transparent = noData == undefined ? -1 : noData * 0x010101;
  // A few samples in each direction are enough for a good average
  const skip = Math.max(1, factor / MAX_SAMPLES_PER_SIDE);
  // Sums per cell while averaging; without shrinking, pixels are written directly
  const isAveraging = factor > 1;
  const sums = new Float32Array(isAveraging ? cellCount * (isGray ? 1 : 4) : 0);
  const counts = new Uint32Array(isAveraging ? cellCount : 0);
  let min = Infinity;
  let max = -Infinity;
  if (isGray) {
    values.fill(NaN);
  }

  const decoder = await getDecoder(format.compression, format.decoderParameters);
  for (const block of job.blocks) {
    const planes: Samples[] = [];
    for (const plane of block.planes) {
      planes.push(toSamples((await decoder.decode(plane)) as ArrayBuffer, format));
    }
    const isPlanar = planes.length > 1;
    const pixelStep = isPlanar ? 1 : blockSamples;
    const step = pixelStep * skip;
    const r = planes[0]!;
    const g = isPlanar ? planes[1]! : r;
    const b = isPlanar ? planes[2]! : r;
    const a = isPlanar ? planes[3]! : r;
    const gAt = isPlanar ? 0 : 1;
    const bAt = isPlanar ? 0 : 2;
    const aAt = isPlanar ? 0 : 3;
    const isPlainColor = color.kind === "rgb" && !color.hasAlpha && !isPlanar;
    // Damaged or truncated blocks leave the rest empty
    const rows = Math.min(block.rows, Math.floor(r.length / (blockWidth * pixelStep)));

    const rowStep = block.rows >= factor ? skip : 1;
    for (let row = rowStep >> 1; row < rows; row += rowStep) {
      const cellY = Math.floor((block.y + row) / factor) - y0;
      if (cellY < 0 || cellY >= height) {
        continue;
      }
      let i = (row * blockWidth + fromX - job.blockX) * pixelStep;
      let cell = cellY * width + Math.floor(fromX / factor) - x0;
      let x = fromX;
      if (!isAveraging && isPlainColor && r instanceof Uint8Array) {
        for (; x < toX; x++, i += step) {
          const rgb = r[i]! | (r[i + 1]! << 8) | (r[i + 2]! << 16);
          pixels32[cell++] = rgb === transparent ? 0 : 0xff000000 | rgb;
        }
        continue;
      }
      while (x < toX) {
        // One cell's part of the row, summed up in local variables because this is the hot loop
        const cellEnd = Math.min(toX, x + factor - (x % factor));
        const pixels = Math.ceil((cellEnd - x) / skip);
        x = cellEnd;
        if (color.kind === "gray") {
          let sum = 0;
          let count = 0;
          for (let n = 0; n < pixels; n++, i += step) {
            const v = r[i]!;
            if (v !== noData && Number.isFinite(v)) {
              sum += v;
              count++;
              min = v < min ? v : min;
              max = v > max ? v : max;
            }
          }
          if (isAveraging) {
            sums[cell]! += sum;
            counts[cell]! += count;
          } else if (count > 0) {
            values[cell] = sum;
          }
          cell++;
          continue;
        }

        let redSum = 0;
        let greenSum = 0;
        let blueSum = 0;
        let alphaSum = 0;
        if (isPlainColor && r instanceof Uint8Array) {
          let opaque = 0;
          for (let n = 0; n < pixels; n++, i += step) {
            const red = r[i]!;
            const green = r[i + 1]!;
            const blue = r[i + 2]!;
            if (red !== noData || green !== noData || blue !== noData) {
              redSum += red;
              greenSum += green;
              blueSum += blue;
              opaque++;
            }
          }
          sums[cell * 4]! += redSum * 255;
          sums[cell * 4 + 1]! += greenSum * 255;
          sums[cell * 4 + 2]! += blueSum * 255;
          sums[cell * 4 + 3]! += opaque * 255;
          counts[cell]! += pixels;
          cell++;
          continue;
        }
        for (let n = 0; n < pixels; n++, i += step) {
          let red = r[i]!;
          let green: number;
          let blue: number;
          let alpha = 255;
          if (color.kind === "palette") {
            const { colorMap } = color;
            const size = colorMap.length / 3;
            const index = red;
            // The transparent value of a palette image is an index, not a color
            if (index === noData) {
              continue;
            }
            red = colorMap[index]! / 256;
            green = colorMap[index + size]! / 256;
            blue = colorMap[index + 2 * size]! / 256;
          } else {
            green = g[i + gAt]!;
            blue = b[i + bAt]!;
            if (color.kind === "ycbcr") {
              const cb = green - 128;
              const cr = blue - 128;
              const luma = red;
              red = Math.max(0, Math.round(luma + 1.402 * cr));
              green = Math.max(0, Math.round(luma - 0.34414 * cb - 0.71414 * cr));
              blue = Math.max(0, Math.round(luma + 1.772 * cb));
            } else if (color.hasAlpha) {
              alpha = Math.min(255, a[i + aAt]!);
            }
            if (red === noData && green === noData && blue === noData) {
              continue;
            }
          }
          redSum += (red > 255 ? 255 : red) * alpha;
          greenSum += (green > 255 ? 255 : green) * alpha;
          blueSum += (blue > 255 ? 255 : blue) * alpha;
          alphaSum += alpha;
        }
        if (isAveraging) {
          sums[cell * 4]! += redSum;
          sums[cell * 4 + 1]! += greenSum;
          sums[cell * 4 + 2]! += blueSum;
          sums[cell * 4 + 3]! += alphaSum;
          counts[cell]! += pixels;
        } else if (alphaSum > 0) {
          rgba[cell * 4] = redSum / alphaSum;
          rgba[cell * 4 + 1] = greenSum / alphaSum;
          rgba[cell * 4 + 2] = blueSum / alphaSum;
          rgba[cell * 4 + 3] = alphaSum;
        }
        cell++;
      }
    }
  }

  if (isAveraging) {
    for (let cell = 0; cell < cellCount; cell++) {
      const count = counts[cell]!;
      if (count === 0) {
        continue;
      }
      if (isGray) {
        values[cell] = sums[cell]! / count;
        continue;
      }
      const alpha = sums[cell * 4 + 3]!;
      if (alpha > 0) {
        rgba[cell * 4] = sums[cell * 4]! / alpha;
        rgba[cell * 4 + 1] = sums[cell * 4 + 1]! / alpha;
        rgba[cell * 4 + 2] = sums[cell * 4 + 2]! / alpha;
        rgba[cell * 4 + 3] = alpha / count;
      }
    }
  }
  const raster: Raster = isGray ? { width, height, values } : { width, height, rgba };
  return { raster, x: x0, y: y0, min, max };
}
