// SPDX-License-Identifier: MPL-2.0

import { fromCustomClient } from "geotiff";
import type { GeoTIFFImage } from "geotiff";

import type { ByteReader } from "./ByteReader";
import type { Block, ChunkFormat, ColorModel, DecodeJob } from "./decodeChunk";

/** Strips are read and decoded in runs of at least this many rows. */
const STRIP_CHUNK_ROWS = 32;
/** NewSubfileType bits */
const REDUCED_IMAGE = 1;
const TRANSPARENCY_MASK = 4;

/** Pixel to CRS: x = a * column + b * row + c, y = d * column + e * row + f. */
export type Affine = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** A rectangle of pixels or cells; x1 and y1 are exclusive. */
export type Rect = { x0: number; y0: number; x1: number; y1: number };

type BlockIndex = { offsets: ArrayLike<number>; sizes: ArrayLike<number> };

/** One resolution of the file: the full image or an overview. */
export class TiffLevel {
  public readonly width: number;
  public readonly height: number;
  public readonly isTiled: boolean;
  /** Width of a tile, or of the whole strip. */
  public readonly blockWidth: number;
  /** Rows of a tile, or of the smallest part of a strip that can be decoded on its own. */
  public readonly blockRows: number;
  readonly #image: GeoTIFFImage;
  readonly #reader: ByteReader;
  readonly #format: ChunkFormat;
  /** 1, or the number of bands to read when each band is stored separately. */
  readonly #planes: number;
  readonly #stripRows: number;
  readonly #rowBytes: number;
  #index?: Promise<BlockIndex>;

  public constructor(image: GeoTIFFImage, reader: ByteReader, format: ChunkFormat, planes: number) {
    this.#image = image;
    this.#reader = reader;
    this.#format = format;
    this.#planes = planes;
    this.width = image.getWidth();
    this.height = image.getHeight();
    this.isTiled = image.isTiled;
    this.blockWidth = image.getTileWidth();
    this.#stripRows = image.getTileHeight();
    this.#rowBytes = Math.ceil((this.width * format.blockSamples * format.bitsPerSample) / 8);
    // Uncompressed rows can be read one by one, however long the strips are
    this.blockRows = !this.isTiled && format.compression === 1 ? 1 : this.#stripRows;
  }

  /** Rows of the chunks that are read for a given shrink factor. */
  public chunkRows(factor: number): number {
    return this.isTiled
      ? this.blockRows
      : this.blockRows * Math.ceil(Math.max(STRIP_CHUNK_ROWS, factor) / this.blockRows);
  }

  async #loadIndex(): Promise<BlockIndex> {
    const directory = this.#image.fileDirectory;
    const [offsets, sizes] = await Promise.all([
      directory.loadValue(this.isTiled ? "TileOffsets" : "StripOffsets"),
      directory.loadValue(this.isTiled ? "TileByteCounts" : "StripByteCounts"),
    ]);
    if (offsets == undefined || (sizes == undefined && this.blockRows !== 1)) {
      throw new Error("The GeoTIFF has no index of its strips or tiles");
    }
    const toArray = (value: unknown) =>
      (typeof value === "number" ? [value] : (value ?? [])) as ArrayLike<number>;
    return { offsets: toArray(offsets), sizes: toArray(sizes) };
  }

  /**
   * Read the compressed data of a chunk. With `rowsPerCell`, strips that aren't needed to average
   * that many rows per cell are skipped.
   */
  public async readChunk(
    rect: Rect,
    factor: number,
    rowsPerCell: number = Infinity,
  ): Promise<DecodeJob> {
    this.#index ??= this.#loadIndex().catch((error: unknown) => {
      this.#index = undefined; // Try again with the next chunk
      throw error;
    });
    const index = await this.#index;
    const x1 = Math.min(rect.x1, this.width);
    const y1 = Math.min(rect.y1, this.height);
    const blocks = this.isTiled
      ? [await this.#readTile(index, rect)]
      : await this.#readStrips(index, stripRuns(rect.y0, y1, this.blockRows, factor, rowsPerCell));
    return {
      format: this.#format,
      blocks: blocks.filter((block) => block != undefined),
      blockX: this.isTiled ? rect.x0 : 0,
      x: rect.x0,
      y: rect.y0,
      width: x1 - rect.x0,
      height: y1 - rect.y0,
      factor,
    };
  }

  async #readTile(index: BlockIndex, rect: Rect): Promise<Block | undefined> {
    const tilesPerRow = Math.ceil(this.width / this.blockWidth);
    const tilesPerPlane = tilesPerRow * Math.ceil(this.height / this.blockRows);
    const tile = (rect.y0 / this.blockRows) * tilesPerRow + rect.x0 / this.blockWidth;
    return await this.#readBlock(rect.y0, this.blockRows, (plane) => {
      const i = tile + plane * tilesPerPlane;
      return [Number(index.offsets[i]), Number(index.sizes[i])];
    });
  }

  async #readStrips(
    index: BlockIndex,
    runs: { y: number; rows: number }[],
  ): Promise<(Block | undefined)[]> {
    const stripsPerPlane = Math.ceil(this.height / this.#stripRows);
    return await Promise.all(
      runs.map(async ({ y, rows }) => {
        const strip = Math.floor(y / this.#stripRows);
        return await this.#readBlock(y, rows, (plane) => {
          const i = strip + plane * stripsPerPlane;
          const offset = Number(index.offsets[i]);
          const size = index.sizes.length > 0 ? Number(index.sizes[i]) : Infinity;
          if (this.#format.compression !== 1 || offset === 0) {
            return [offset, size];
          }
          const skipped = (y - strip * this.#stripRows) * this.#rowBytes;
          return [offset + skipped, Math.min(rows * this.#rowBytes, size - skipped)];
        });
      }),
    );
  }

  async #readBlock(
    y: number,
    rows: number,
    locate: (plane: number) => [offset: number, size: number],
  ): Promise<Block | undefined> {
    const ranges = Array.from({ length: this.#planes }, (_unused, plane) => locate(plane));
    // Empty strips and tiles are left out of the file ("sparse")
    if (ranges.some(([offset, size]) => !(offset > 0) || !(size > 0))) {
      return undefined;
    }
    const planes = await Promise.all(
      ranges.map(async ([offset, size]) => await this.#reader.read(offset, size)),
    );
    return { y, rows, planes };
  }
}

/** The strips between two rows that have at least one of the `rowsPerCell` rows to average. */
export function stripRuns(
  y0: number,
  y1: number,
  stripRows: number,
  factor: number,
  rowsPerCell: number,
): { y: number; rows: number }[] {
  const runs: { y: number; rows: number }[] = [];
  const skips = stripRows * rowsPerCell < factor;
  const spacing = factor / rowsPerCell;
  for (let y = y0; y < y1; y += stripRows) {
    const rows = Math.min(stripRows, y1 - y);
    if (skips) {
      // The first sampled row at or after y; they are at floor((k + 0.5) * spacing)
      const sampled = Math.floor((Math.ceil(y / spacing - 0.5) + 0.5) * spacing);
      if (sampled >= y + rows) {
        continue;
      }
    }
    runs.push({ y, rows });
  }
  return runs;
}

export type TiffFile = {
  /** The full image, then its overviews from fine to coarse. */
  levels: TiffLevel[];
  epsg: number;
  affine: Affine;
  isGray: boolean;
};

function colorModel(
  photometric: number,
  samples: number,
  colorMap: ArrayLike<number> | undefined,
): ColorModel {
  if (photometric === 3 && colorMap) {
    return { kind: "palette", colorMap };
  }
  if (photometric === 6 && samples >= 3) {
    return { kind: "ycbcr" };
  }
  return samples >= 3 ? { kind: "rgb", hasAlpha: samples >= 4 } : { kind: "gray" };
}

async function createLevel(
  image: GeoTIFFImage,
  first: GeoTIFFImage,
  reader: ByteReader,
  { littleEndian }: { littleEndian: boolean },
): Promise<{ level: TiffLevel; color: ColorModel }> {
  const directory = image.fileDirectory;
  const samples = image.getSamplesPerPixel();
  const color = colorModel(
    Number(directory.getValue("PhotometricInterpretation")),
    samples,
    (await directory.loadValue("ColorMap")) ?? undefined,
  );
  const isPlanar = image.planarConfiguration === 2 && samples > 1;
  const usedSamples = color.kind === "rgb" ? Math.min(samples, 4) : color.kind === "ycbcr" ? 3 : 1;
  const compression = Number(directory.getValue("Compression") ?? 1);
  const format: ChunkFormat = {
    compression,
    decoderParameters: {
      tileWidth: image.getTileWidth(),
      tileHeight: image.getTileHeight(),
      planarConfiguration: image.planarConfiguration,
      bitsPerSample: Array.from(directory.getValue("BitsPerSample") ?? [1]),
      predictor: Number((await directory.loadValue("Predictor")) ?? 1),
      samplesPerPixel: samples,
      JPEGTables: await directory.loadValue("JPEGTables"),
      LercParameters: await directory.loadValue("LercParameters"),
      // Used by our patch of geotiff, to undo the predictor
      littleEndian,
    } as ChunkFormat["decoderParameters"],
    blockWidth: image.getTileWidth(),
    blockSamples: isPlanar ? 1 : samples,
    bitsPerSample: image.fileDirectory.getValue("BitsPerSample")?.[0] ?? 1,
    sampleFormat: image.getSampleFormat(),
    littleEndian,
    color,
    noData: first.getGDALNoData() ?? undefined,
  };
  return { level: new TiffLevel(image, reader, format, isPlanar ? usedSamples : 1), color };
}

function readAffine(image: GeoTIFFImage): Affine {
  const matrix = image.fileDirectory.getValue("ModelTransformation");
  if (matrix != undefined) {
    return [matrix[0]!, matrix[1]!, matrix[3]!, matrix[4]!, matrix[5]!, matrix[7]!];
  }
  const [x, y] = image.getOrigin() as [number, number];
  const [scaleX, scaleY] = image.getResolution() as [number, number];
  return [scaleX, 0, x, 0, scaleY, y];
}

/** Read the header of a GeoTIFF. */
export async function openTiff(
  client: Parameters<typeof fromCustomClient>[0],
  reader: ByteReader,
): Promise<TiffFile> {
  // Not in the types: read the header in blocks, which are cached
  const options = { blockSize: 64 * 1024 } as Parameters<typeof fromCustomClient>[1];
  const tiff = await fromCustomClient(client, options);
  const count = await tiff.getImageCount();
  const first = await tiff.getImage(0);
  const { level, color } = await createLevel(first, first, reader, tiff);
  const levels = [level];
  for (let i = 1; i < count; i++) {
    const image = await tiff.getImage(i);
    const type = Number(image.fileDirectory.getValue("NewSubfileType") ?? 0);
    const isOverview =
      ((type & REDUCED_IMAGE) !== 0 && (type & TRANSPARENCY_MASK) === 0) ||
      Number(image.fileDirectory.getValue("SubfileType")) === 2;
    if (isOverview) {
      levels.push((await createLevel(image, first, reader, tiff)).level);
    }
  }
  levels.sort((a, b) => b.width - a.width);
  const keys = first.getGeoKeys() ?? {};
  return {
    levels,
    epsg: Number(keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey ?? 4326),
    affine: readAffine(first),
    isGray: color.kind === "gray",
  };
}
