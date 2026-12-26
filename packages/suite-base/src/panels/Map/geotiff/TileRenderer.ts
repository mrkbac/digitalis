// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";

import { lngLatToWebMercator, webMercatorToLngLat } from "../geo";
import { ChunkQueue } from "./ChunkQueue";
import type { Rect, TiffFile, TiffLevel } from "./TiffFile";
import { type Crs, createCrs } from "./crs";
import { type DecodedChunk, type DecodeJob, firstCell, type Raster } from "./decodeChunk";
import {
  copyRaster,
  createRaster,
  type GrayRange,
  rasterBytes,
  samplePixel,
  shrinkRaster,
} from "./raster";

const log = Logger.getLogger(__filename);

export const TILE_SIZE = 512;
/** The projection is exact at this many points per tile side and interpolated between them. */
const GRID_CELLS = 16;
/** Below this zoom tiles cover so much of the Earth that every pixel is projected. */
const GRID_MIN_ZOOM = 6;
/** Size limit of the overview that is built for files without one. */
const MAX_OVERVIEW_SIZE = 4096;
/** Files whose smallest image is at most this big are drawn from the file at every zoom. */
const SMALL_IMAGE_SIZE = 1024;
/** A tile never reads more pixels; it is drawn from a coarser image instead. */
const MAX_TILE_SOURCE_PIXELS = 4096 * 4096;
/** The gray levels of single-band files come from the largest image up to this size. */
const MAX_RANGE_IMAGE_SIZE = 2048;
/** How much coarser than the overview the first look at a striped file is. */
const PREVIEW_FACTOR = 16;
/** Rows averaged per pixel of a shrunk striped image; other strips are neither read nor decoded. */
const ROWS_PER_CELL = 1;
/** Strips are cut into pieces of this many columns, so that tiles don't hold on to whole rows. */
const STRIP_COLUMNS = 8192;
const MAX_LATITUDE = 85.051129;
const WORLD_METERS = 2 * Math.PI * 6378137;

export type TileInfo = {
  /** West, south, east, north */
  bounds: [number, number, number, number];
  /** Zoom at which tiles have the file's full resolution. */
  maxZoom: number;
};

export type RenderedTile = {
  rgba: Uint8ClampedArray<ArrayBuffer>;
  /** False while a better version is being made: ask again later. */
  isFinal: boolean;
};

export type TileRendererOptions = {
  decode: (job: DecodeJob) => Promise<DecodedChunk>;
  /** Chunks read or decoded at the same time. */
  concurrency: number;
  /** Decoded pixels to keep. */
  cacheBytes: number;
};

type CachedChunk = { chunk: Promise<DecodedChunk>; signals: AbortSignal[]; bytes: number };

/** The overview of a file that has none, filled in while the file is read. */
type Overview = {
  base: TiffLevel;
  factor: number;
  raster: Raster;
  /** Resolves once there is something to show. */
  started: Promise<void>;
  isComplete: boolean;
};

/** Where to read a tile's pixels: `factor` x `factor` pixels of an image of the file become one. */
type TileSource = { level: TiffLevel; factor: number; useOverview: boolean };

/** Draws Web Mercator map tiles from a GeoTIFF, reading only what each tile needs. */
export class TileRenderer {
  public readonly info: TileInfo;
  readonly #file: TiffFile;
  readonly #crs: Crs;
  readonly #options: TileRendererOptions;
  readonly #queue: ChunkQueue;
  readonly #chunks = new Map<string, CachedChunk>();
  #cachedBytes = 0;
  /** CRS to pixel */
  readonly #inverse: readonly [number, number, number, number, number, number];
  #overview?: Overview;
  #range: GrayRange = { min: Infinity, max: -Infinity };
  #isRangeFinal: boolean;
  #rangeReady?: Promise<void>;

  public constructor(file: TiffFile, options: TileRendererOptions) {
    this.#file = file;
    this.#options = options;
    this.#queue = new ChunkQueue(options.concurrency);
    this.#crs = createCrs(file.epsg);
    const [a, b, c, d, e, f] = file.affine;
    const det = a * e - b * d;
    if (!(Math.abs(det) > 0)) {
      throw new Error("The GeoTIFF doesn't say where it is on the map");
    }
    this.#inverse = [
      e / det,
      -b / det,
      (b * f - c * e) / det,
      -d / det,
      a / det,
      (c * d - a * f) / det,
    ];
    this.#isRangeFinal = !file.isGray;
    this.info = this.#createInfo();
  }

  #pixelToMercator(column: number, row: number): [number, number] {
    const [a, b, c, d, e, f] = this.#file.affine;
    const [lon, lat] = this.#crs.toLngLat(a * column + b * row + c, d * column + e * row + f);
    return lngLatToWebMercator([lon, Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat))]);
  }

  #createInfo(): TileInfo {
    const { width, height } = this.#file.levels[0]!;
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    const steps = 32; // Edges are curved on the map
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      for (const [column, row] of [
        [t * width, 0],
        [t * width, height],
        [0, t * height],
        [width, t * height],
      ] as const) {
        const [x, y] = this.#pixelToMercator(column, row);
        west = Math.min(west, x);
        east = Math.max(east, x);
        south = Math.min(south, y);
        north = Math.max(north, y);
      }
    }
    const [x, y] = this.#pixelToMercator(width / 2, height / 2);
    const [x1, y1] = this.#pixelToMercator(width / 2 + 1, height / 2);
    const [x2, y2] = this.#pixelToMercator(width / 2, height / 2 + 1);
    const pixelMeters = Math.min(Math.hypot(x1 - x, y1 - y), Math.hypot(x2 - x, y2 - y));
    const maxZoom = Math.ceil(Math.log2(WORLD_METERS / TILE_SIZE / pixelMeters) - 0.01);
    const [westLon, southLat] = webMercatorToLngLat(west, south);
    const [eastLon, northLat] = webMercatorToLngLat(east, north);
    const isWrapped = westLon < -180 || eastLon > 180;
    return {
      bounds: [isWrapped ? -180 : westLon, southLat, isWrapped ? 180 : eastLon, northLat],
      maxZoom: Math.min(24, Math.max(0, maxZoom)),
    };
  }

  /** Draw a tile, or return undefined where the file has no pixels. */
  public async renderTile(
    z: number,
    x: number,
    y: number,
    signal: AbortSignal,
  ): Promise<RenderedTile | undefined> {
    const rgba = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
    let isEmpty = true;
    let isFinal = true;
    // A file may use longitudes of 0 to 360, or cross the antimeridian
    for (const turn of this.#crs.isGeographic ? [0, 360, -360] : [0]) {
      const grid = this.#projectTile(z, x, y, turn);
      if (!grid) {
        continue;
      }
      const source = this.#pickSource(grid);
      if (this.#file.isGray) {
        await this.#loadRange();
      }
      // Work that finishes meanwhile makes this tile outdated, so check before reading
      const isComplete =
        this.#isRangeFinal && (!source.useOverview || this.#overview?.isComplete === true);
      const range = this.#range;
      const view = await this.#readWindow(source, grid.pixels, signal);
      signal.throwIfAborted();
      drawTile(grid, view, range, rgba);
      isEmpty = false;
      isFinal &&= isComplete;
    }
    return isEmpty ? undefined : { rgba, isFinal };
  }

  /** Full-image pixel positions of a grid of points in a tile, or undefined outside the image. */
  #projectTile(z: number, x: number, y: number, turn: number): TileGrid | undefined {
    const cells = z < GRID_MIN_ZOOM ? TILE_SIZE : GRID_CELLS;
    const points = cells + 1;
    const columns = new Float64Array(points * points);
    const rows = new Float64Array(points * points);
    const { width, height } = this.#file.levels[0]!;
    const [a, b, c, d, e, f] = this.#inverse;
    const tileMeters = WORLD_METERS / 2 ** z;
    for (let j = 0; j < points; j++) {
      const my = WORLD_METERS / 2 - (y + j / cells) * tileMeters;
      for (let i = 0; i < points; i++) {
        const mx = (x + i / cells) * tileMeters - WORLD_METERS / 2;
        const [lon, lat] = webMercatorToLngLat(mx, my);
        const point = this.#crs.fromLngLat([lon + turn, lat]);
        const at = j * points + i;
        columns[at] = point ? a * point[0] + b * point[1] + c : NaN;
        rows[at] = point ? d * point[0] + e * point[1] + f : NaN;
      }
    }

    // The part of the image under the tile, and the smallest step between neighboring pixels
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let step = Infinity;
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        const at = j * points + i;
        const cx = [
          columns[at]!,
          columns[at + 1]!,
          columns[at + points]!,
          columns[at + points + 1]!,
        ];
        const cy = [rows[at]!, rows[at + 1]!, rows[at + points]!, rows[at + points + 1]!];
        const left = Math.min(...cx);
        const right = Math.max(...cx);
        const top = Math.min(...cy);
        const bottom = Math.max(...cy);
        if (!(right > 0 && left < width && bottom > 0 && top < height)) {
          continue; // Also when a corner is NaN
        }
        x0 = Math.min(x0, left);
        x1 = Math.max(x1, right);
        y0 = Math.min(y0, top);
        y1 = Math.max(y1, bottom);
        step = Math.min(
          step,
          Math.hypot(cx[1]! - cx[0]!, cy[1]! - cy[0]!),
          Math.hypot(cx[2]! - cx[0]!, cy[2]! - cy[0]!),
        );
      }
    }
    if (x1 <= x0) {
      return undefined;
    }
    return {
      cells,
      columns,
      rows,
      width,
      height,
      pixels: {
        x0: Math.max(0, x0),
        y0: Math.max(0, y0),
        x1: Math.min(width, x1),
        y1: Math.min(height, y1),
      },
      step: (step * cells) / TILE_SIZE,
    };
  }

  /** The coarsest image that is still sharp in this tile, if it is small enough to read. */
  #pickSource({ step, pixels }: TileGrid): TileSource {
    const { levels } = this.#file;
    const full = levels[0]!;
    const area = (pixels.x1 - pixels.x0) * (pixels.y1 - pixels.y0);
    const scaleOf = (level: TiffLevel) => full.width / level.width;
    let index = 0;
    while (
      index + 1 < levels.length &&
      (scaleOf(levels[index + 1]!) <= step * 1.01 ||
        area / scaleOf(levels[index]!) ** 2 > MAX_TILE_SOURCE_PIXELS)
    ) {
      index++;
    }
    const level = levels[index]!;
    const shrink = (step * 1.01) / scaleOf(level);
    const smallestSide = Math.min(level.width, level.height);
    const factor = 2 ** Math.floor(Math.log2(Math.max(1, Math.min(shrink, smallestSide))));
    if (level === levels.at(-1) && Math.max(level.width, level.height) > SMALL_IMAGE_SIZE) {
      const built = overviewFactor(level);
      const isTooBig = area / scaleOf(level) ** 2 > MAX_TILE_SOURCE_PIXELS;
      if (factor >= Math.max(2, built) || isTooBig) {
        return { level, factor: Math.max(1, factor / built), useOverview: true };
      }
    }
    return { level, factor, useOverview: false };
  }

  /** Read the part of an image that covers `pixels` of the full image, plus a border. */
  async #readWindow(
    { level, factor, useOverview }: TileSource,
    pixels: Rect,
    signal: AbortSignal,
  ): Promise<Window> {
    const full = this.#file.levels[0]!;
    const cellFactor = useOverview ? overviewFactor(level) * factor : factor;
    const scaleX = (full.width / level.width) * cellFactor;
    const scaleY = (full.height / level.height) * cellFactor;
    const columns = firstCell(level.width, cellFactor);
    const rows = firstCell(level.height, cellFactor);
    const x = Math.max(0, Math.min(columns - 1, Math.floor(pixels.x0 / scaleX) - 1));
    const y = Math.max(0, Math.min(rows - 1, Math.floor(pixels.y0 / scaleY) - 1));
    const width = Math.max(1, Math.min(columns, Math.ceil(pixels.x1 / scaleX) + 1) - x);
    const height = Math.max(1, Math.min(rows, Math.ceil(pixels.y1 / scaleY) + 1) - y);
    if (useOverview) {
      const overview = this.#startOverview(level);
      await overview.started;
      const raster = shrinkRaster(overview.raster, factor, { x, y, width, height });
      return { raster, x, y, scaleX, scaleY };
    }

    const raster = createRaster(width, height, this.#file.isGray ? "gray" : "color");
    const chunkWidth = level.isTiled
      ? level.blockWidth
      : Math.min(level.width, STRIP_COLUMNS * factor);
    const chunkHeight = level.chunkRows(factor);
    const loads: Promise<void>[] = [];
    // Chunks hold the cells whose center they contain
    const half = Math.floor(factor / 2);
    const firstRow = Math.floor((y * factor + half) / chunkHeight);
    const lastRow = Math.floor(((y + height - 1) * factor + half) / chunkHeight);
    const firstColumn = Math.floor((x * factor + half) / chunkWidth);
    const lastColumn = Math.floor(((x + width - 1) * factor + half) / chunkWidth);
    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        const rect = {
          x0: column * chunkWidth,
          y0: row * chunkHeight,
          x1: (column + 1) * chunkWidth,
          y1: (row + 1) * chunkHeight,
        };
        loads.push(
          this.#loadChunk(level, rect, factor, signal).then((chunk) => {
            copyRaster(chunk, { raster, x, y });
          }),
        );
      }
    }
    await Promise.all(loads);
    return { raster, x, y, scaleX, scaleY };
  }

  async #loadChunk(
    level: TiffLevel,
    rect: Rect,
    factor: number,
    signal: AbortSignal,
  ): Promise<DecodedChunk> {
    const key = `${level.width}/${factor}/${rect.x0}/${rect.y0}`;
    let entry = this.#chunks.get(key);
    if (entry) {
      // Move to the end: the first entries are dropped first
      this.#chunks.delete(key);
      this.#chunks.set(key, entry);
      if (entry.bytes === 0) {
        entry.signals.push(signal); // Still loading
      }
      try {
        return await entry.chunk;
      } catch (error) {
        // Dropped for the tiles that asked before this one
        if (signal.aborted || !isAbortError(error)) {
          throw error;
        }
        return await this.#loadChunk(level, rect, factor, signal);
      }
    }
    const signals = [signal];
    entry = {
      signals,
      bytes: 0,
      chunk: this.#queue.run(
        async () => await this.#options.decode(await level.readChunk(rect, factor, ROWS_PER_CELL)),
        signals,
      ),
    };
    this.#chunks.set(key, entry);
    try {
      const chunk = await entry.chunk;
      entry.bytes = rasterBytes(chunk.raster);
      entry.signals = [];
      this.#cachedBytes += entry.bytes;
      for (const [oldKey, old] of this.#chunks) {
        if (this.#cachedBytes <= this.#options.cacheBytes) {
          break;
        }
        if (old.bytes > 0) {
          this.#cachedBytes -= old.bytes;
          this.#chunks.delete(oldKey);
        }
      }
      return chunk;
    } catch (error) {
      this.#chunks.delete(key);
      throw error;
    }
  }

  /** Find the gray levels of a single-band file. */
  async #loadRange(): Promise<void> {
    this.#rangeReady ??= (async () => {
      const level = this.#file.levels.find(
        ({ width, height }) => Math.max(width, height) <= MAX_RANGE_IMAGE_SIZE,
      );
      if (level) {
        await this.#readAll(level, 1, Infinity, (chunk) => {
          this.#extendRange(chunk);
        });
        this.#isRangeFinal = true;
        return;
      }
      await this.#startOverview(this.#file.levels.at(-1)!).started;
    })();
    this.#rangeReady.catch(() => {
      this.#rangeReady = undefined; // Try again with the next tile
    });
    await this.#rangeReady;
  }

  #extendRange({ min, max }: DecodedChunk): void {
    this.#range = {
      min: Math.min(this.#range.min, min),
      max: Math.max(this.#range.max, max),
    };
  }

  /**
   * Read a whole image in the background. Parts that can't be read are tried once more at the end
   * and then stay empty; fails if nothing can be read.
   */
  async #readAll(
    level: TiffLevel,
    factor: number,
    rowsPerCell: number,
    onChunk: (chunk: DecodedChunk) => void,
  ): Promise<void> {
    const width = level.isTiled ? level.blockWidth : level.width;
    const height = level.chunkRows(factor);
    const columns = Math.ceil(level.width / width);
    const count = columns * Math.ceil(level.height / height);
    let pending = Array.from({ length: count }, (_unused, i) => i);
    let failed: number[] = [];
    let next = 0;
    let firstError: Error | undefined;
    const readChunks = async () => {
      for (let i = next++; i < pending.length; i = next++) {
        const index = pending[i]!;
        const x0 = (index % columns) * width;
        const y0 = Math.floor(index / columns) * height;
        try {
          const chunk = await this.#queue.run(async () => {
            const rect = { x0, y0, x1: x0 + width, y1: y0 + height };
            return await this.#options.decode(await level.readChunk(rect, factor, rowsPerCell));
          });
          onChunk(chunk);
        } catch (error) {
          failed.push(index);
          firstError ??= error instanceof Error ? error : new Error(String(error));
        }
      }
    };
    const readPending = async () => {
      next = 0;
      failed = [];
      await Promise.all(Array.from({ length: this.#options.concurrency }, readChunks));
    };
    await readPending();
    if (failed.length > 0 && failed.length < count) {
      pending = failed;
      await readPending();
    }
    if (failed.length === count) {
      throw firstError!;
    }
    if (failed.length > 0) {
      log.warn(`${failed.length} of ${count} parts of a GeoTIFF can't be read:`, firstError);
    }
  }

  #startOverview(base: TiffLevel): Overview {
    if (this.#overview) {
      return this.#overview;
    }
    const factor = overviewFactor(base);
    const raster = createRaster(
      firstCell(base.width, factor),
      firstCell(base.height, factor),
      this.#file.isGray ? "gray" : "color",
    );
    const extendsRange = !this.#isRangeFinal;
    const previewFactor = factor * PREVIEW_FACTOR;
    const hasPreview =
      !base.isTiled &&
      base.blockRows * 4 <= previewFactor &&
      Math.min(base.width, base.height) >= previewFactor * 4;
    const { promise: started, resolve, reject } = Promise.withResolvers<void>();
    const overview: Overview = { base, factor, raster, started, isComplete: false };
    this.#overview = overview;
    const fill = async () => {
      if (hasPreview) {
        await this.#fillPreview(overview, previewFactor);
        resolve();
      }
      let count = 0;
      await this.#readAll(base, factor, ROWS_PER_CELL, (chunk) => {
        copyRaster(chunk, { raster, x: 0, y: 0 });
        if (extendsRange) {
          this.#extendRange(chunk);
        }
        if (++count === this.#options.concurrency) {
          resolve();
        }
      });
      overview.isComplete = true;
      this.#isRangeFinal = true;
      resolve();
    };
    fill().catch((error: unknown) => {
      // Try again with the next tile
      this.#overview = undefined;
      this.#rangeReady = undefined;
      reject(error);
    });
    return overview;
  }

  /** Fill the overview with a blurry version made from a few rows. */
  async #fillPreview({ base, factor, raster }: Overview, previewFactor: number): Promise<void> {
    const preview = createRaster(
      firstCell(base.width, previewFactor),
      firstCell(base.height, previewFactor),
      this.#file.isGray ? "gray" : "color",
    );
    await this.#readAll(base, previewFactor, 1, (chunk) => {
      copyRaster(chunk, { raster: preview, x: 0, y: 0 });
      if (!this.#isRangeFinal) {
        this.#extendRange(chunk);
      }
    });
    enlargeRaster(preview, raster, factor / previewFactor);
  }
}

/** How much an image is shrunk to keep all of it in memory. */
function overviewFactor(level: TiffLevel): number {
  let factor = 1;
  while (
    Math.max(level.width, level.height) / factor > MAX_OVERVIEW_SIZE &&
    factor * 2 <= Math.min(level.width, level.height)
  ) {
    factor *= 2;
  }
  return factor;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

type TileGrid = {
  cells: number;
  /** Full-image pixel column and row at each grid point. */
  columns: Float64Array;
  rows: Float64Array;
  /** Size of the full image. */
  width: number;
  height: number;
  /** Part of the full image under the tile. */
  pixels: Rect;
  /** Full-image pixels per tile pixel. */
  step: number;
};

type Window = { raster: Raster; x: number; y: number; scaleX: number; scaleY: number };

function enlargeRaster(source: Raster, target: Raster, scale: number): void {
  const placed = { raster: source, x: 0, y: 0 };
  if ("values" in source && "values" in target) {
    for (let y = 0; y < target.height; y++) {
      const row = Math.min(source.height - 1, Math.floor(y * scale));
      for (let x = 0; x < target.width; x++) {
        const column = Math.min(source.width - 1, Math.floor(x * scale));
        target.values[y * target.width + x] = source.values[row * source.width + column]!;
      }
    }
  } else if ("rgba" in target) {
    for (let y = 0; y < target.height; y++) {
      for (let x = 0; x < target.width; x++) {
        const at = (y * target.width + x) * 4;
        const range = { min: 0, max: 0 };
        samplePixel(placed, (x + 0.5) * scale, (y + 0.5) * scale, range, target.rgba, at);
      }
    }
  }
}

function drawTile(
  { cells, columns, rows, width, height }: TileGrid,
  view: Window,
  range: GrayRange,
  rgba: Uint8ClampedArray,
): void {
  const { scaleX, scaleY } = view;
  const points = cells + 1;
  const size = TILE_SIZE / cells;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const at = j * points + i;
      const c00 = columns[at]!;
      const c01 = columns[at + 1]!;
      const c10 = columns[at + points]!;
      const c11 = columns[at + points + 1]!;
      const r00 = rows[at]!;
      const r01 = rows[at + 1]!;
      const r10 = rows[at + points]!;
      const r11 = rows[at + points + 1]!;
      const isOutside =
        !(Math.max(c00, c01, c10, c11) > 0 && Math.min(c00, c01, c10, c11) < width) ||
        !(Math.max(r00, r01, r10, r11) > 0 && Math.min(r00, r01, r10, r11) < height);
      if (isOutside) {
        continue;
      }
      for (let py = 0; py < size; py++) {
        const ty = (py + 0.5) / size;
        const columnStart = c00 + (c10 - c00) * ty;
        const columnEnd = c01 + (c11 - c01) * ty;
        const rowStart = r00 + (r10 - r00) * ty;
        const rowEnd = r01 + (r11 - r01) * ty;
        let target = ((j * size + py) * TILE_SIZE + i * size) * 4;
        for (let px = 0; px < size; px++, target += 4) {
          const tx = (px + 0.5) / size;
          const column = columnStart + (columnEnd - columnStart) * tx;
          const row = rowStart + (rowEnd - rowStart) * tx;
          if (column >= 0 && column < width && row >= 0 && row < height && rgba[target + 3] === 0) {
            samplePixel(view, column / scaleX, row / scaleY, range, rgba, target);
          }
        }
      }
    }
  }
}
