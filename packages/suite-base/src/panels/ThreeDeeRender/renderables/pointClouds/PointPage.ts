// SPDX-License-Identifier: MPL-2.0

import type * as THREE from "three/webgpu";

import { type PointMask } from "@digitalis/message-path";

import { storedFields } from "./PointMaskPass";
import { RasterPoints } from "./RasterPoints";
import { SpeedArrows } from "./SpeedArrows";
import { TILE_WORDS } from "./TileCuller";
import type { FilterShader } from "./filterShader";
import { TILE_POINTS } from "./scanTiles";

/** A scan's place: a contiguous range of points of a page */
export type StoredScan = {
  page: PointPage;
  start: number;
  count: number;
  slot: number;
  /** Its tiles in the page's table of tiles */
  tiles: Uint32Array;
  /** The points to draw, all if undefined */
  mask?: PointMask;
  /** Tested on the GPU. Then `mask` is unset and the slots show all points. */
  isOnGpu?: boolean;
};

/** Room in the table of tiles, at the least */
const MIN_TILES = 1024;

/** Index of the first of `sorted` for which `isAfter` holds, as it does for all that follow */
export function firstIndex<T>(sorted: readonly T[], isAfter: (item: T) => boolean): number {
  let from = 0;
  let to = sorted.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (isAfter(sorted[middle]!)) {
      to = middle;
    } else {
      from = middle + 1;
    }
  }
  return from;
}

/**
 * Buffers for a part of a decay history, drawn as one point set. A history takes further pages as
 * it gets longer, so that it never has to copy all of its points into larger buffers, and none of
 * them is larger than a GPU can bind.
 */
export class PointPage {
  public readonly points: RasterPoints;
  public positions = new Float32Array(0);
  public colors = new Uint8Array(0);
  #slots = new Uint16Array(0);
  /** Room for this many points */
  public capacity = 0;
  /** Points of its scans */
  public livePoints = 0;
  /** The stored fields of the filter on the GPU, for each point */
  public fields: Uint32Array | undefined;
  /** The frames of the filter on the GPU, for each scan slot of all pages */
  public frames: THREE.StorageBufferAttribute | undefined;
  /** The same for the next filter, while they are written */
  public nextFields: Uint32Array | undefined;
  /** When its scans last moved within the buffers (performance.now()) */
  public packedAt = -Infinity;
  /** Its scans in the order of their points, which don't overlap */
  #scans: StoredScan[] = [];
  /** The table of tiles that the points are drawn by, see RasterPoints.setTiles */
  #tiles = new Uint32Array(0);
  #freeTiles: number[] = [];
  /** Slot of the all-zero pose */
  readonly #hiddenSlot: number;

  public constructor(points: RasterPoints, hiddenSlot: number) {
    this.points = points;
    this.#hiddenSlot = hiddenSlot;
  }

  public dispose(): void {
    this.#scans = [];
    this.livePoints = 0;
    this.fields = undefined;
    this.nextFields = undefined;
    this.resize(0, [], undefined);
    this.points.dispose();
  }

  /** Shows arrows from `origins`, without speeds at first, or none */
  public setArrows(origins: THREE.StorageBufferAttribute | undefined): void {
    const arrows = origins && new SpeedArrows(origins);
    arrows?.setSpeeds(new Float32Array(this.capacity).fill(NaN));
    this.points.setSpeedArrows(arrows);
  }

  public positionsOf({ start, count }: StoredScan): Float32Array {
    return this.positions.subarray(start * 3, (start + count) * 3);
  }

  public colorsOf({ start, count }: StoredScan): Uint8Array {
    return this.colors.subarray(start * 4, (start + count) * 4);
  }

  /** The scan that has point `index` */
  public scanAt(index: number): StoredScan | undefined {
    const scan = this.#scans[this.#indexFrom(index + 1) - 1];
    return scan && index < scan.start + scan.count ? scan : undefined;
  }

  /** One past the last point of its scans */
  public end(): number {
    const endmost = this.#scans.at(-1);
    return endmost ? endmost.start + endmost.count : 0;
  }

  /** Adds a scan whose points were written; `spheres` are around its tiles */
  public add(scan: StoredScan, spheres: Float32Array): void {
    this.#scans.splice(this.#indexFrom(scan.start), 0, scan);
    this.livePoints += scan.count;
    scan.tiles = this.#addTiles(spheres);
    this.writeSlots(scan);
    this.#writeTiles(scan);
    this.#markTiles(scan);
  }

  /** Gives the scan's room back and hides its points */
  public remove(scan: StoredScan, { keepsList = false }: { keepsList?: boolean } = {}): void {
    if (!keepsList) {
      this.#scans.splice(this.#indexFrom(scan.start), 1);
    }
    this.livePoints -= scan.count;
    this.#slots.fill(this.#hiddenSlot, scan.start, scan.start + scan.count);
    this.points.markSlots(scan.start, scan.count);
    for (const tile of scan.tiles) {
      this.#tiles.fill(0, tile * TILE_WORDS, (tile + 1) * TILE_WORDS);
      this.#freeTiles.push(tile);
    }
    this.#markTiles(scan);
  }

  /** Forgets scans removed with `keepsList`: taking many out one by one takes seconds */
  public dropFromList(removed: ReadonlySet<StoredScan>): void {
    this.#scans = this.#scans.filter((scan) => !removed.has(scan));
  }

  /** Points in the scan's slot are drawn with its pose, others are hidden */
  public writeSlots({ start, count, slot, mask }: StoredScan): void {
    const slots = this.#slots;
    if (!mask) {
      slots.fill(slot, start, start + count);
      return;
    }
    const hidden = this.#hiddenSlot;
    const change = hidden ^ slot;
    for (let first = 0; first < count; first += 32) {
      const word = mask[first >>> 5]!;
      const end = Math.min(32, count - first);
      // No branch per point, which would be slow where shown and hidden points mix
      for (let bit = 0, at = start + first; bit < end; bit++, at++) {
        slots[at] = hidden ^ (change & -((word >>> bit) & 1));
      }
    }
  }

  /** Its tiles say where the scan's points are and which pose they have */
  #writeTiles({ start, count, slot, tiles }: StoredScan): void {
    for (const [index, tile] of tiles.entries()) {
      const first = index * TILE_POINTS;
      this.#tiles.set(
        [start + first, Math.min(TILE_POINTS, count - first), slot],
        tile * TILE_WORDS + 4,
      );
    }
  }

  /** Takes room in the table for the tiles around `spheres` */
  #addTiles(spheres: Float32Array): Uint32Array {
    const tiles = new Uint32Array(spheres.length / 4);
    const used = this.points.tileCount;
    const added = Math.max(0, tiles.length - this.#freeTiles.length);
    if ((used + added) * TILE_WORDS > this.#tiles.length) {
      // A larger table takes new shaders, so it grows rarely; it is small next to the points
      const table = new Uint32Array(Math.max(MIN_TILES, (used + added) * 2) * TILE_WORDS);
      table.set(this.#tiles);
      this.#tiles = table;
      this.points.setTiles(table);
    }
    const floats = new Float32Array(this.#tiles.buffer);
    for (let i = 0; i < tiles.length; i++) {
      const tile = this.#freeTiles.pop() ?? this.points.tileCount++;
      floats.set(spheres.subarray(i * 4, (i + 1) * 4), tile * TILE_WORDS);
      tiles[i] = tile;
    }
    return tiles;
  }

  /** Queues the upload of a scan's tiles, neighbors in the table at once */
  #markTiles({ tiles }: StoredScan): void {
    const sorted = tiles.toSorted();
    for (let from = 0, i = 1; i <= sorted.length; i++) {
      if (sorted[i] !== sorted[i - 1]! + 1) {
        this.points.markTiles(sorted[from]!, i - from);
        from = i;
      }
    }
  }

  /** Tests all scans on the GPU again. Those filtered on the CPU show what their slots say. */
  public queueAll(): void {
    this.points.clearFilterQueue();
    let first: StoredScan | undefined;
    let end = 0;
    const flush = () => {
      if (first) {
        this.points.queueFilter(first.start, end - first.start, {
          showsAll: first.isOnGpu !== true,
        });
      }
    };
    // Scans next to each other are tested at once, with the hidden points between them
    for (const scan of this.#scans) {
      if (first?.isOnGpu !== scan.isOnGpu || !first) {
        flush();
        first = scan;
      }
      end = scan.start + scan.count;
    }
    flush();
  }

  /**
   * Start of a free range of `count` points: at `next` (after the newest scan), else at the start
   * (space freed by expired scans), else after all scans, else any other free gap.
   */
  public findRoom(count: number, next = 0): number | undefined {
    if (this.capacity - this.livePoints < count) {
      return undefined;
    }
    for (const start of [next, 0, this.end()]) {
      if (start + count <= this.capacity && !this.#overlapsScan(start, count)) {
        return start;
      }
    }
    let free = 0;
    for (const scan of this.#scans) {
      if (scan.start - free >= count) {
        return free;
      }
      free = scan.start + scan.count;
    }
    return undefined;
  }

  #overlapsScan(start: number, count: number): boolean {
    const at = this.#indexFrom(start);
    const before = this.#scans[at - 1];
    const after = this.#scans[at];
    return (
      (before != undefined && before.start + before.count > start) ||
      (after != undefined && after.start < start + count)
    );
  }

  /** Index of the first scan whose points start at `start` or later */
  #indexFrom(start: number): number {
    return firstIndex(this.#scans, (scan) => scan.start >= start);
  }

  /**
   * Reallocates the buffers at `capacity` points with its scans packed from 0 in the order of
   * `scans`, which also drops any gaps between them.
   */
  public resize(
    capacity: number,
    scans: readonly StoredScan[],
    shader: FilterShader | undefined,
  ): void {
    const positions = new Float32Array(capacity * 3);
    const colors = new Uint8Array(capacity * 4);
    // Two 16-bit slots per 32-bit word on the GPU, so round up to whole words
    const slots = new Uint16Array(Math.ceil(capacity / 2) * 2).fill(this.#hiddenSlot);
    const perPoint = shader ? storedFields(shader).length : 0;
    const fields = perPoint > 0 ? new Uint32Array(capacity * perPoint) : undefined;
    const arrows = this.points.speedArrows();
    const speeds = arrows && new Float32Array(capacity).fill(NaN);
    let next = 0;
    for (const scan of scans) {
      const { start, count } = scan;
      speeds?.set(arrows!.speeds().subarray(start, start + count), next);
      positions.set(this.positionsOf(scan), next * 3);
      colors.set(this.colorsOf(scan), next * 4);
      if (this.fields && fields) {
        const words = this.fields.subarray(start * perPoint, (start + count) * perPoint);
        fields.set(words, next * perPoint);
      }
      scan.start = next;
      next += count;
    }
    this.#scans = [...scans];
    this.packedAt = performance.now();
    this.capacity = capacity;
    this.positions = positions;
    this.colors = colors;
    this.#slots = slots;
    this.nextFields = undefined;
    for (const scan of scans) {
      this.writeSlots(scan);
      this.#writeTiles(scan);
    }
    // New arrays are uploaded in full on first use
    this.points.setArrays(positions, colors, slots);
    if (speeds) {
      arrows.setSpeeds(speeds);
    }
    this.points.markTiles(0, this.points.tileCount);
    if (shader) {
      this.fields = fields;
      this.points.setFilter(shader, { fields, frames: this.frames, cpuMask: () => undefined });
      this.queueAll();
    }
    // A pick before the next frame must not draw the old order
    this.points.updateShapes();
  }
}
