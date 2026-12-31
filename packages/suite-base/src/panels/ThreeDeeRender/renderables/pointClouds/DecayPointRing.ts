// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import { packPointFields, type PointLayout, type PointMask } from "@digitalis/message-path";

import { BaseUserData, PickedPart, Renderable } from "../../Renderable";
import type { Renderer } from "../../Renderer";
import { sameBytes } from "../../math";
import { isRecordingPlacement, recordLookup } from "../../placement";
import { makePose, Pose } from "../../transforms";
import type { HistoryLimits } from "../pointExtensionUtils";
import { applyStyle, DecayScan } from "./DecayScan";
import { storedFields, storedKey, writeStoredFields } from "./PointMaskPass";
import { MAX_SET_POINTS } from "./PointRaster";
import { POSE_FLOATS, PointColorEncoding, PointShape, RasterPoints } from "./RasterPoints";
import { KeptSources, ScanSource } from "./ScanSource";
import { TILE_WORDS } from "./TileCuller";
import { TimeSpans } from "./TimeSpans";
import { applyCameraFallback, convertPointColorEncoding } from "./cameraColor";
import type { FilterShader, ShaderFields } from "./filterShader";
import { isPointVisible, scanFilterMask, shaderFieldsOf, type PointFilter } from "./pointFilter";
import { copyPositions, createTileOrder, createTileSpheres, TILE_POINTS } from "./scanTiles";

/** One accumulated scan: a contiguous range of the ring's buffers */
type RingScan = {
  recordId?: string;
  receiveTime: bigint;
  messageTime: bigint;
  frameId: string;
  /** The message's own pose in its frame */
  pose: Pose;
  slot: number;
  start: number;
  count: number;
  /** The message's number of each stored point, see `createTileOrder` */
  order: Uint32Array | undefined;
  /** Its tiles in the ring's table of tiles */
  tiles: Uint32Array;
  /** Layer colors before camera paint, held only for scans that are painted. */
  unpaintedColors?: Uint8Array;
  paintedPoints?: Uint8Array;
  /** The points to draw, all if undefined, and the `PointFilter.key` that chose them */
  mask?: PointMask;
  filterKey?: string;
  /** Tested on the GPU, by `#gpu`. Then `mask` is unset and the slots show all points. */
  isOnGpu?: boolean;
  /** The points a filter on the GPU shows, once the CPU had to know */
  gpuMask?: { filter: PointFilter; mask: PointMask | undefined };
  /** The fields a filter read last, so that a changed limit doesn't need the message again */
  filterFields?: { names: readonly string[]; layout: PointLayout; types: ShaderFields };
  /** Transforms epoch its pose row was computed at; undefined while it has no row */
  posedAt: number | undefined;
  /** Transforms epoch its placement last failed at (no transform), so it waits for a change */
  failedAt: number | undefined;
  /** It keeps its place through a seek until the transforms around it are read again */
  isHeld?: boolean;
  /** The ring kept 1 in this many scans around this one (its intake rate, raised by thinning) */
  stride: number;
  /** The scan's message, while KeptSources has room for it */
  source?: ScanSource;
  /** When it was written into the buffers (performance.now()) */
  pushedAt: number;
  /** Stands for the scan once it was pointed at */
  object?: DecayScan;
};

export type RingScanInfo = Pick<
  RingScan,
  "receiveTime" | "messageTime" | "frameId" | "pose" | "recordId"
>;

/**
 * Scans whose pose row is (re)computed per frame. New scans and ones still missing a transform go
 * first; the rest are rechecked in turns, for transforms that arrive late.
 */
const POSE_REFRESH_BUDGET = 128;
/** New scans are placed for at least this long (ms) per frame, for histories of many small scans */
const POSE_NEW_BUDGET_MS = 2;
/** Of those, scans whose transform was missing at the last change (so one that never comes can't use them all) */
const POSE_RETRY_BUDGET = 16;
/**
 * Time (ms) per frame to filter older scans again after the filter changed, e.g. by a slider. A
 * long history takes several frames; at 120 FPS one frame has 8 ms.
 */
const FILTER_BUDGET_MS = 2;
/** How full a history read again may get at most, for the guess whether it could be denser */
const DENSER_MARGIN = 0.9;
/** Rows are rebased once the newest scan is this far (m) from their origin, to keep float32 precise */
const REBASE_DISTANCE = 1_000;
const IDENTITY_POSE = makePose();

/** Index of the first of `sorted` for which `isAfter` holds, as it does for all that follow */
function firstIndex(sorted: readonly RingScan[], isAfter: (scan: RingScan) => boolean): number {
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

/** `values` of each point, `width` numbers for each, in the order that the points are stored in */
function inOrder<T extends Float32Array | Uint8Array>(
  values: T,
  order: Uint32Array | undefined,
  width: number,
  out = new (values.constructor as new (length: number) => T)(values.length),
): T {
  if (!order) {
    out.set(values);
    return out;
  }
  for (let i = 0, at = 0; i < order.length; i++) {
    const from = order[i]! * width;
    for (let j = 0; j < width; j++) {
      out[at++] = values[from + j]!;
    }
  }
  return out;
}

/** Like `inOrder` for RGBA colors, a word each, because playback does it for every scan */
function copyColors(colors: Uint8Array, order: Uint32Array | undefined, out: Uint8Array): void {
  if (!order || colors.byteOffset % 4 !== 0 || out.byteOffset % 4 !== 0) {
    inOrder(colors, order, 4, out);
    return;
  }
  const from = new Uint32Array(colors.buffer, colors.byteOffset, order.length);
  const to = new Uint32Array(out.buffer, out.byteOffset, order.length);
  for (let i = 0; i < order.length; i++) {
    to[i] = from[order[i]!]!;
  }
}

function maskInOrder(mask: PointMask, order: Uint32Array): PointMask {
  const out = new Uint32Array(Math.ceil(order.length / 32));
  for (let i = 0; i < order.length; i++) {
    const from = order[i]!;
    out[i >>> 5]! |= ((mask[from >>> 5]! >>> (from & 31)) & 1) << (i & 31);
  }
  return out;
}

/** Packed rows in the order that the points are stored in */
function layoutInOrder(layout: PointLayout, order: Uint32Array | undefined): PointLayout {
  if (!order) {
    return layout;
  }
  const { view, step } = layout;
  const bytes = new Uint8Array(view.buffer, view.byteOffset, layout.count * step);
  const rows = inOrder(bytes, order, step);
  return { ...layout, view: new DataView(rows.buffer) };
}

/** Reads the message of a scan again, e.g. from the recording */
export type ReadScanSource = (scan: RingScanInfo) => Promise<ScanSource | undefined>;

/** How the ring draws its points (mirrors the topic's point settings) */
export type RingStyle = {
  shape: PointShape;
  /** Squares instead of circles, for the point shape */
  square: boolean;
  pointSize: number;
  cubeSize: number;
  outline: boolean;
  transparent: boolean;
  encoding: PointColorEncoding;
};

const tempPose = makePose();
const tempMatrix = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const tempPoint = new THREE.Vector3();

/** Capacity growth factor: bounds overshoot to 50% at the cost of a few more reallocations */
const GROWTH = 1.5;
/** Shrink once live points use less than 1/SHRINK_BELOW of the buffers (hysteresis vs. GROWTH) */
const SHRINK_BELOW = 4;
/** Room in the table of tiles, at the least */
const MIN_TILES = 1024;
/** Buffers below this many points are never shrunk; not worth a reallocation */
const MIN_SHRINK_CAPACITY = 1_000_000;

/**
 * What the transforms resolve to depends on the tree's contents (its version, which frame offset
 * edits bump too) and, when the tree is complete, the playback time: it then shows only transforms
 * received by then.
 */
function transformsKey(
  tree: Renderer["transformTree"],
  currentTime: bigint,
): { version: number; time: bigint | undefined } {
  return { version: tree.version, time: tree.isComplete() ? currentTime : undefined };
}

/** Writes the top 3 rows of an affine matrix (three.js stores columns) */
function writePoseRows(out: Float32Array, offset: number, m: THREE.Matrix4): void {
  const e = m.elements;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      out[offset + row * 4 + col] = e[col * 4 + row]!;
    }
  }
}

/** The matrix whose top 3 rows writePoseRows() stored */
function readPoseRows(out: THREE.Matrix4, row: Float32Array): THREE.Matrix4 {
  const [a, b, c, x, d, e, f, y, g, h, i, z] = row as unknown as Parameters<THREE.Matrix4["set"]>;
  return out.set(a, b, c, x, d, e, f, y, g, h, i, z, 0, 0, 0, 1);
}

/**
 * Older scans of a point cloud decay history, accumulated in one set of GPU buffers.
 *
 * Scans are written into a ring of preallocated buffers and drawn as one point set. Every point
 * still gets exactly its own scan's transform: each point stores its scan's slot, and one matrix
 * per slot is refreshed every frame, so late transforms and frame changes move old scans just like
 * separate objects. Points of free slots and evicted scans point at an all-zero row, which hides
 * them.
 *
 * Over its limits the ring thins evenly instead of dropping its oldest scans: it drops every other
 * scan and from then on keeps 1 in twice as many new ones, so the whole decay window stays visible
 * at a lower density.
 */
export class DecayPointRing extends Renderable<BaseUserData, /*TRenderer=*/ undefined> {
  public override pickable = true;
  /** What the shown decay limit notice says, to format it again only when that changes */
  public noticeKey: string | undefined;
  /** Receive times of which it was given every scan; the ones since expired are taken out */
  public readonly covered = new TimeSpans();

  readonly #limits: HistoryLimits;
  /** Point budget (a setting, so it can change at runtime; see enforceLimits) */
  #maxPoints: number;
  /** Slot index of the all-zero pose */
  readonly #hiddenSlot: number;
  #capacity = 0;
  #positions = new Float32Array(0);
  #colors = new Uint8Array(0);
  #slots = new Uint16Array(0);
  #scans: RingScan[] = [];
  /** The same scans in the order of their points in the buffers, which don't overlap */
  #scansByStart: RingScan[] = [];
  readonly #records = new Map<string, RingScan>();
  #expiredUntil: bigint | undefined;
  /** The settings its scans were decoded with, "mixed" once they differ */
  #decodeKey: string | undefined;
  #filter: PointFilter | undefined;
  /**
   * The filter of the scans that are filtered on the GPU. It can be an older one than `#filter`:
   * scans keep it until it is their turn. `fields` has its stored fields for each point.
   */
  #gpu: { filter: PointFilter; shader: FilterShader; fields: Uint32Array | undefined } | undefined;
  /** The fields for the next filter on the GPU, written over several frames */
  #next: { key: string; fields: Uint32Array; scans: Set<RingScan> } | undefined;
  /** Whether the last frame's budget ran out before every scan had the filter */
  #filterPending = false;
  /** Where the next frame goes on, counted from the newest scan */
  #filterFrom = 0;
  #freeSlots: number[];
  /** The table of tiles that the points are drawn by, see RasterPoints.setTiles */
  #tiles = new Uint32Array(0);
  #freeTiles: number[] = [];
  readonly #points: RasterPoints;
  /** Receive time of the newest scan evicted to stay in budget, not because it expired */
  #budgetEvictedUntil: bigint | undefined;
  /** Points across live scans (the buffers can be larger, e.g. after one oversized scan) */
  #livePoints = 0;
  /** Keeps 1 in this many pushed scans; doubles each time the history is thinned */
  #stride = 1;
  /** Scans pushed since the last kept one */
  #sinceKept = 0;
  /** One past the highest slot ever used; poses beyond it stay zero and aren't uploaded */
  #slotsUsed = 0;
  /** Fixed frame the pose rows are in, undefined until the first frame */
  #rowsFrame: string | undefined;
  /** Rows are relative to this point in the fixed frame, so they stay small in float32 */
  #rowsOrigin: THREE.Vector3 | undefined;
  /** Where the next turn of rechecking outdated rows starts */
  #recheckFrom = 0;
  /** Where the next turn of retrying scans that were missing a transform starts */
  #retryFrom = 0;
  /** Bumped whenever what the transforms resolve to may have changed, see #transformsKey */
  #epoch = 0;
  #lastKey: { version: number; time: bigint | undefined } | undefined;
  /** Rows left to (re)compute after the last frame's budget ran out */
  #posesPending = false;
  /** A scan was placed far from the rows' origin: rebase them all next frame */
  #rebase = false;
  #style: RingStyle;
  readonly #kept: KeptSources;
  readonly #readSource: ReadScanSource | undefined;
  /** Names of the values the points of the last scan had */
  #fieldNames: readonly string[] = [];
  /** When the scans last moved within the buffers (performance.now()) */
  #packedAt = -Infinity;

  public constructor(
    topic: string,
    style: RingStyle,
    limits: HistoryLimits,
    {
      kept = new KeptSources(),
      readSource,
    }: {
      /** Shared by the rings of a layer, so that it bounds their memory together */
      kept?: KeptSources;
      readSource?: ReadScanSource;
    } = {},
  ) {
    super(`${topic}:decay`, undefined, {
      receiveTime: -1n,
      messageTime: -1n,
      frameId: "",
      pose: makePose(),
      settingsPath: [],
      settings: { visible: true },
      topic,
    });
    this.#limits = limits;
    this.#style = style;
    this.#kept = kept;
    this.#readSource = readSource;
    this.#maxPoints = limits.maxPoints;
    this.#hiddenSlot = limits.maxEntries;
    this.#freeSlots = Array.from(
      { length: limits.maxEntries },
      (_, i) => limits.maxEntries - 1 - i,
    );
    this.#points = new RasterPoints(`${topic}:PointCloud:decay`, {
      scanSlots: limits.maxEntries,
    });
    this.#points.userData.computeBounds = this.#computeBounds;
    this.add(this.#points);
    this.setStyle(style);
    this.visible = false;
  }

  /** The drawn point set */
  public points(): RasterPoints {
    return this.#points;
  }

  public override dispose(): void {
    // A disposed ring can stay reachable (e.g. as the selection), so drop the point arrays too
    for (const scan of this.#scans) {
      this.#kept.release(scan);
      scan.object?.dispose();
    }
    this.#scans = [];
    this.#scansByStart = [];
    this.#records.clear();
    this.#livePoints = 0;
    this.#resize(0);
    this.#points.dispose();
    super.dispose();
  }

  /** The settings that scans pushed from now on are decoded with */
  public setDecodeKey(key: string): void {
    this.#decodeKey = this.#decodeKey == undefined || this.#decodeKey === key ? key : "mixed";
  }

  /**
   * After a seek: keeps only the scans received from `from` to `to`. Returns false if the history
   * must be read again as a whole, because nothing is left or a new read would show something else.
   */
  public keepSpan(
    { from, to }: { from: bigint; to: bigint },
    { decodeKey, reservePoints }: { decodeKey: string; reservePoints: number },
  ): boolean {
    if (
      this.#decodeKey !== decodeKey ||
      this.needsSources() ||
      (this.#budgetEvictedUntil != undefined && this.#budgetEvictedUntil >= from) ||
      // Without an ID, a scan can't be told from another one or a changed one
      this.#records.size !== this.#scans.length
    ) {
      return false;
    }
    this.expire(from);
    this.#expiredUntil = from;
    this.#keepOnly((scan) => scan.receiveTime <= to);
    this.covered.clip({ from, to });
    const covered = Number(this.covered.duration());
    if (
      this.#scans.length === 0 ||
      covered === 0 ||
      // Thinned until there was room for more again: parts are less dense
      this.#scans.some(({ stride }) => stride !== this.#stride)
    ) {
      return false;
    }
    if (this.#stride === 1) {
      return true;
    }
    // Thinned for a time with more points: read again if this span has room for twice as many
    const growth = (2 * Number(to - from)) / covered;
    return (
      this.#livePoints * growth + reservePoints >
        Math.min(this.#maxPoints, MAX_SET_POINTS) * DENSER_MARGIN ||
      this.#scans.length * growth > this.#limits.maxEntries * DENSER_MARGIN
    );
  }

  /** Before a seek takes transforms away: scans stay where they are until these are back */
  public holdPoses(): void {
    for (const scan of this.#scans) {
      scan.isHeld = scan.posedAt != undefined;
    }
  }

  /** Scans received before this have expired */
  public expiredUntil(): bigint | undefined {
    return this.#expiredUntil;
  }

  /** The earliest header stamp of its scans */
  public oldestMessageTime(): bigint | undefined {
    return this.#scans.reduce<bigint | undefined>(
      (min, { messageTime }) => (min == undefined || messageTime < min ? messageTime : min),
      undefined,
    );
  }

  /** Point budget for growing the buffers; set before push() so a raised limit applies at once */
  public setMaxPoints(maxPoints: number): void {
    this.#maxPoints = maxPoints;
  }

  /**
   * The scan a picked point belongs to, and the point's number in it. The buffers may have changed
   * between drawing the pick and reading it back: "stale" if the number means nothing anymore.
   */
  public override pickedPart(
    object: THREE.Object3D,
    index: number | undefined,
    drawnAt: number,
  ): PickedPart | "stale" {
    for (let node: THREE.Object3D | null = object; node && node !== this; node = node.parent) {
      if (node instanceof DecayScan) {
        // Its highlight, which has the points in the stored order
        const instanceIndex = index != undefined ? node.numberOf(index) : undefined;
        return { renderable: node as unknown as Renderable, instanceIndex };
      }
    }
    const scan =
      index != undefined && this.#packedAt <= drawnAt
        ? this.#scans.find(({ start, count }) => index >= start && index < start + count)
        : undefined;
    if (index == undefined || !scan || scan.pushedAt > drawnAt) {
      return "stale";
    }
    return {
      renderable: this.#objectOf(scan) as unknown as Renderable,
      instanceIndex: this.#objectOf(scan).numberOf(index - scan.start),
    };
  }

  /** The layer's latest scan is part of the same cloud */
  public override pickedWith(): THREE.Object3D {
    return this.parent ?? this;
  }

  #objectOf(scan: RingScan): DecayScan {
    if (!scan.object) {
      const { recordId, receiveTime, messageTime, frameId, pose } = scan;
      let reading: Promise<ScanSource | undefined> | undefined;
      const read = async () => {
        const source = await this.#readSource?.({
          recordId,
          receiveTime,
          messageTime,
          frameId,
          pose,
        });
        if (source && this.#scans.includes(scan)) {
          this.#kept.keep(scan, source);
        }
        return source;
      };
      scan.object = new DecayScan(this.userData.topic ?? "", messageTime, pose, {
        arrays: () =>
          this.#scans.includes(scan)
            ? {
                positions: this.#positions.subarray(scan.start * 3, (scan.start + scan.count) * 3),
                colors: this.#colors.subarray(scan.start * 4, (scan.start + scan.count) * 4),
                mask: this.#maskOf(scan),
                order: scan.order,
              }
            : undefined,
        source: () => scan.source,
        readSource: async () =>
          await (reading ??= read().finally(() => {
            reading = undefined;
          })),
        fieldNames: () => this.#fieldNames,
        style: () => this.#style,
      });
      this.add(scan.object);
      this.#placeObject(scan);
    }
    return scan.object;
  }

  /** Puts the scan's object where the GPU draws the scan */
  #placeObject({ object, slot }: RingScan): void {
    if (!object) {
      return;
    }
    const row = this.#points.poses()!.subarray(slot * POSE_FLOATS, (slot + 1) * POSE_FLOATS);
    object.visible = row[0] !== 0 || row[1] !== 0 || row[2] !== 0;
    if (object.visible) {
      readPoseRows(tempMatrix, row).decompose(object.position, object.quaternion, object.scale);
    }
  }

  /** Its tiles say where the scan's points are and which pose they have */
  #writeTiles({ start, count, slot, tiles }: RingScan): void {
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
    const used = this.#points.tileCount;
    const added = Math.max(0, tiles.length - this.#freeTiles.length);
    if ((used + added) * TILE_WORDS > this.#tiles.length) {
      // A larger table takes new shaders, so it grows rarely; it is small next to the points
      const table = new Uint32Array(Math.max(MIN_TILES, (used + added) * 2) * TILE_WORDS);
      table.set(this.#tiles);
      this.#tiles = table;
      this.#points.setTiles(table);
    }
    const floats = new Float32Array(this.#tiles.buffer);
    for (let i = 0; i < tiles.length; i++) {
      const tile = this.#freeTiles.pop() ?? this.#points.tileCount++;
      floats.set(spheres.subarray(i * 4, (i + 1) * 4), tile * TILE_WORDS);
      tiles[i] = tile;
    }
    return tiles;
  }

  /** Queues the upload of a scan's tiles, neighbors in the table at once */
  #markTiles({ tiles }: RingScan): void {
    const sorted = tiles.toSorted();
    for (let from = 0, i = 1; i <= sorted.length; i++) {
      if (sorted[i] !== sorted[i - 1]! + 1) {
        this.#points.markTiles(sorted[from]!, i - from);
        from = i;
      }
    }
  }

  /** Number of accumulated scans */
  public scanCount(): number {
    return this.#scans.length;
  }

  /** Total points across accumulated scans */
  public pointCount(): number {
    return this.#livePoints;
  }

  /**
   * Whether the ring holds this scan: same receive time and header stamp, and (only on such a tie,
   * so playback pays nothing) the same points and colors. Distinct records can share both times,
   * e.g. the segments of one sweep published together.
   */
  public holds(
    receiveTime: bigint,
    messageTime: bigint,
    positions: Float32Array,
    colors: Uint8Array,
  ): boolean {
    let at = firstIndex(this.#scans, (scan) => scan.receiveTime >= receiveTime);
    for (; this.#scans[at]?.receiveTime === receiveTime; at++) {
      const scan = this.#scans[at]!;
      if (
        scan.messageTime === messageTime &&
        scan.count * 3 === positions.length &&
        sameBytes(
          this.#positions.subarray(scan.start * 3, (scan.start + scan.count) * 3),
          inOrder(positions, scan.order, 3),
        ) &&
        sameBytes(
          scan.unpaintedColors ??
            this.#colors.subarray(scan.start * 4, (scan.start + scan.count) * 4),
          inOrder(colors, scan.order, 4),
        )
      ) {
        return true;
      }
    }
    return false;
  }

  public holdsRecord(recordId: string): boolean {
    return this.#records.has(recordId);
  }

  /** A historical scan that playback now draws as its latest belongs only in that layer. */
  public removeRecord(recordId: string): void {
    const scan = this.#records.get(recordId);
    if (scan) {
      this.#scans.splice(this.#scans.indexOf(scan), 1);
      this.#free(scan);
    }
  }

  /** The ring keeps 1 in this many scans (1 until it is first over its limits) */
  public stride(): number {
    return this.#stride;
  }

  /** Receive time of the oldest accumulated scan */
  public oldestReceiveTime(): bigint | undefined {
    return this.#scans[0]?.receiveTime;
  }

  /**
   * Receive time of the newest scan dropped to stay in the point budget where thinning couldn't
   * help (scans too large to thin around, or a latest scan that alone fills the budget). Once this
   * is older than the decay window, nothing in the window is missing.
   */
  public budgetEvictedUntil(): bigint | undefined {
    return this.#budgetEvictedUntil;
  }

  public setStyle(
    style: RingStyle,
    { preserveColors = false }: { preserveColors?: boolean } = {},
  ): void {
    const points = this.#points;
    this.#style = style;
    if (preserveColors && points.encoding !== style.encoding) {
      for (const scan of this.#scans) {
        convertPointColorEncoding(
          this.#colors.subarray(scan.start * 4, (scan.start + scan.count) * 4),
          style.encoding,
        );
        if (scan.unpaintedColors) {
          scan.unpaintedColors = scan.unpaintedColors.slice();
          convertPointColorEncoding(scan.unpaintedColors, style.encoding);
        }
      }
      this.#markAllColors();
    }
    applyStyle(points, style);
    for (const { object } of this.#scans) {
      object?.updateStyle();
    }
  }

  #markAllColors(): void {
    this.#points.markAllColors();
    for (const { object } of this.#scans) {
      object?.updatePoints();
    }
  }

  /**
   * Draws only the points `filter` matches. The scans it already holds follow in `updateFilter`;
   * ones whose points are no longer known keep what they show until `refilter` gets them again.
   */
  public setFilter(next: PointFilter | undefined): void {
    // Clouds of a topic can have different fields. The same filter with fewer of them stays.
    const old = this.#gpu;
    const isPartial =
      next?.shader != undefined &&
      old?.filter.key === next.key &&
      storedFields(next.shader).length < storedFields(old.shader).length;
    const filter = isPartial ? old.filter : next;
    this.#filter = filter;
    if (!filter) {
      for (const scan of this.#scans) {
        scan.filterFields = undefined;
        scan.gpuMask = undefined;
        if (scan.isOnGpu === true) {
          scan.isOnGpu = false;
          scan.filterKey = undefined;
          scan.object?.updatePoints();
        }
      }
      this.#gpu = undefined;
      this.#next = undefined;
      this.#points.setMask(undefined);
    } else if (
      this.#canStartGpu(filter) &&
      this.#scans.every((scan) => this.#hasFilterFields(scan))
    ) {
      this.#startGpu(filter);
    }
  }

  /** Whether the fields the filter reads on the GPU are written, or there are none */
  #canStartGpu({ shader }: PointFilter): boolean {
    return (
      shader != undefined &&
      (this.#scans.length === 0 ||
        storedFields(shader).length === 0 ||
        (this.#gpu != undefined && storedKey(this.#gpu.shader) === storedKey(shader)))
    );
  }

  /** Writes the fields for a filter on the GPU until the time is up. Returns whether it has all. */
  #prepareGpu(shader: FilterShader, until: number): boolean {
    const key = storedKey(shader);
    const perPoint = storedFields(shader).length;
    if (this.#next?.key !== key) {
      const fields = new Uint32Array(this.#capacity * perPoint);
      this.#next = { key, fields, scans: new Set() };
    }
    const { fields, scans } = this.#next;
    for (const scan of this.#scans) {
      if (!scans.has(scan) && scan.filterFields && this.#fitsShader(scan, shader)) {
        if (performance.now() >= until) {
          return false;
        }
        const { start, count, filterFields } = scan;
        const words = fields.subarray(start * perPoint, (start + count) * perPoint);
        writeStoredFields(shader, filterFields.layout, words);
        scans.add(scan);
      }
    }
    return true;
  }

  /** Filters the scans whose fields are known on the GPU, all at once, if the filter can run there */
  #startGpu(filter: PointFilter): void {
    const { shader } = filter;
    if (!shader || this.#gpu?.filter === filter) {
      return;
    }
    const old = this.#gpu;
    const isSame = old != undefined && storedKey(old.shader) === storedKey(shader);
    for (const scan of this.#scans) {
      if (scan.isOnGpu === true && !this.#fitsShader(scan, shader)) {
        // Keeps what it shows, which the GPU no longer knows
        scan.mask = this.#maskOf(scan);
        scan.isOnGpu = false;
        this.#writeSlots(scan);
        this.#points.markSlots(scan.start, scan.count);
      }
    }
    const size = this.#capacity * storedFields(shader).length;
    const next = this.#next?.key === storedKey(shader) ? this.#next : undefined;
    const fields = isSame
      ? old.fields
      : size > 0
        ? (next?.fields ?? new Uint32Array(size))
        : undefined;
    this.#next = undefined;
    this.#gpu = { filter, shader, fields };
    this.#points.setFilter(shader, { fields, cpuMask: () => undefined });
    for (const scan of this.#scans) {
      if (this.#fitsShader(scan, shader)) {
        const isStored = isSame ? scan.isOnGpu === true : next?.scans.has(scan) === true;
        this.#moveToGpu(scan, { isStored });
        if (isSame && !isStored) {
          this.#points.markFields(scan.start, scan.count); // a new array is uploaded in full
        }
      }
    }
    this.#queueAll();
  }

  /** Lets the GPU test a scan whose fields are known, once it is queued */
  #moveToGpu(scan: RingScan, { isStored }: { isStored: boolean }): void {
    const { filter, shader, fields } = this.#gpu!;
    const { start, count, filterFields } = scan;
    const perPoint = storedFields(shader).length;
    if (!isStored && fields && filterFields) {
      const words = fields.subarray(start * perPoint, (start + count) * perPoint);
      writeStoredFields(shader, filterFields.layout, words);
    }
    scan.isOnGpu = true;
    scan.filterKey = filter.key;
    scan.gpuMask = undefined;
    if (scan.mask) {
      scan.mask = undefined;
      this.#writeSlots(scan);
      this.#points.markSlots(start, count);
    }
    scan.object?.updatePoints();
  }

  /** Tests all scans on the GPU again. Those filtered on the CPU show what their slots say. */
  #queueAll(): void {
    this.#points.clearFilterQueue();
    let first: RingScan | undefined;
    let end = 0;
    const flush = () => {
      if (first) {
        this.#points.queueFilter(first.start, end - first.start, {
          showsAll: first.isOnGpu !== true,
        });
      }
    };
    // Scans next to each other are tested at once, with the hidden points between them
    for (const scan of this.#scansByStart) {
      if (first?.isOnGpu !== scan.isOnGpu || !first) {
        flush();
        first = scan;
      }
      end = scan.start + scan.count;
    }
    flush();
  }

  /** The points of a scan that are drawn, all if undefined */
  #maskOf(scan: RingScan): PointMask | undefined {
    const gpu = this.#gpu;
    if (scan.isOnGpu !== true || !gpu) {
      return scan.mask;
    }
    if (scan.gpuMask?.filter !== gpu.filter) {
      const { start, count, filterFields } = scan;
      const positions = this.#positions.subarray(start * 3, (start + count) * 3);
      const mask = scanFilterMask(gpu.filter, positions, filterFields?.layout);
      scan.gpuMask = { filter: gpu.filter, mask };
    }
    return scan.gpuMask.mask;
  }

  /**
   * Filters scans that still have an older filter, within a budget per frame. Scans take turns, so
   * that a filter that changes every frame reaches all of them.
   */
  public updateFilter(budgetMs = FILTER_BUDGET_MS): void {
    const scans = this.#scans;
    const key = this.#filter?.key;
    const start = performance.now();
    this.#filterPending = false;
    for (let checked = 0; checked < scans.length; checked++) {
      const at = (this.#filterFrom + checked) % scans.length;
      const scan = scans[scans.length - 1 - at]!;
      if (scan.filterKey === key || !this.#readFilterFields(scan)) {
        continue;
      }
      if (performance.now() - start >= budgetMs) {
        this.#filterFrom = at;
        this.#filterPending = true;
        return;
      }
      if (this.#gpu?.filter === this.#filter && this.#fitsShader(scan, this.#gpu?.shader)) {
        this.#moveToGpu(scan, { isStored: false });
        this.#points.markFields(scan.start, scan.count);
        this.#points.queueFilter(scan.start, scan.count);
      } else {
        this.#applyFilter(scan);
      }
    }
    this.#filterFrom = 0;
    const { shader } = this.#filter ?? {};
    if (this.#filter && shader && this.#gpu?.filter !== this.#filter) {
      if (this.#canStartGpu(this.#filter) || this.#prepareGpu(shader, start + budgetMs)) {
        this.#startGpu(this.#filter);
      } else {
        this.#filterPending = true;
      }
    } else if (this.#gpu && !shader && !scans.some(({ isOnGpu }) => isOnGpu === true)) {
      this.#gpu = undefined;
      this.#points.setMask(undefined);
    }
  }

  /** Whether it has a filter, also from the renderable that had it before a seek */
  public isFiltered(): boolean {
    return this.#filter != undefined;
  }

  /** Whether scans still wait for their turn in `updateFilter` */
  public filterPending(): boolean {
    return this.#filterPending;
  }

  /** Whether scans are filtered by an older filter, because their points are no longer known */
  public needsSources(): boolean {
    return this.#scans.some(
      (scan) =>
        scan.filterKey !== this.#filter?.key && !scan.source && !this.#hasFilterFields(scan),
    );
  }

  /** Takes the points of a scan it holds, which were read again, for the next `updateFilter` */
  public refilter(recordId: string, source: ScanSource): void {
    const scan = this.#records.get(recordId);
    if (scan && this.#filter && scan.filterKey !== this.#filter.key) {
      this.#kept.keep(scan, source);
      this.#readFilterFields(scan, source);
    }
  }

  #hasFilterFields({ filterFields }: RingScan): boolean {
    return (this.#filter?.fields ?? []).every(
      (name) => filterFields?.names.includes(name) === true,
    );
  }

  /** Whether a scan has the fields the filter reads, as `shader` expects them */
  #fitsShader(scan: RingScan, shader: FilterShader | undefined): boolean {
    const types = scan.filterFields?.types;
    return (
      shader != undefined &&
      this.#hasFilterFields(scan) &&
      (this.#filter?.fields ?? []).every(
        (name) =>
          types?.has(name) === shader.types.has(name) && types.get(name) === shader.types.get(name),
      )
    );
  }

  /** Copies the fields the filter reads out of the scan's message. Returns whether it has them. */
  #readFilterFields(scan: RingScan, source = scan.source): boolean {
    if (this.#hasFilterFields(scan)) {
      return true;
    }
    const names = this.#filter?.fields ?? [];
    const layout = source?.layout?.();
    scan.filterFields = layout && {
      names,
      layout: layoutInOrder(packPointFields(layout, names), scan.order),
      types: shaderFieldsOf(layout.columns),
    };
    return layout != undefined;
  }

  /** Filters a scan that has the fields the filter reads; `known` is its mask, if known */
  #applyFilter(scan: RingScan, known?: PointMask): void {
    const filter = this.#filter;
    const { start, count } = scan;
    const hadMask = scan.mask != undefined;
    if (scan.isOnGpu === true) {
      scan.isOnGpu = false;
      scan.gpuMask = undefined;
      this.#points.queueFilter(start, count, { showsAll: true });
    }
    scan.filterKey = filter?.key;
    scan.mask =
      known ??
      (filter &&
        scanFilterMask(
          filter,
          this.#positions.subarray(start * 3, (start + count) * 3),
          scan.filterFields?.layout,
        ));
    if (hadMask || scan.mask) {
      this.#writeSlots(scan);
      this.#points.markSlots(start, count);
      scan.object?.updateMask(scan.mask);
    }
  }

  /** Points in the scan's slot are drawn with its pose, others are hidden */
  #writeSlots({ start, count, slot, mask }: RingScan): void {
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

  /**
   * Copies a decoded scan into the ring, unless thinning skips it or the ring already has a scan
   * received at that time. Thins the history when the ring is out of slots, or out of space after
   * growing up to the point budget. A scan older than the newest (read back after a seek) is placed
   * in age order.
   */
  public push(
    {
      source,
      filtered,
      ...info
    }: RingScanInfo & {
      source?: ScanSource;
      /** The mask it was drawn with as the latest scan, and that filter's key */
      filtered?: { mask: PointMask | undefined; key: string | undefined };
    },
    positions: Float32Array,
    colors: Uint8Array,
    unpaintedColors?: Uint8Array,
    paintedPoints?: Uint8Array,
  ): void {
    const count = positions.length / 3;
    // One point set can't address more; such a scan is only ever drawn as the latest
    if (count === 0 || count > MAX_SET_POINTS) {
      return;
    }
    // The same message pushed again (e.g. read back after a seek twice)
    if (
      info.recordId != undefined
        ? this.holdsRecord(info.recordId)
        : this.holds(info.receiveTime, info.messageTime, positions, unpaintedColors ?? colors)
    ) {
      return;
    }
    if (++this.#sinceKept < this.#stride) {
      return;
    }
    this.#sinceKept = 0;
    // Each thinning halves the intake, so a push thins at most once: here for a slot, or below
    // for space
    const thinned = this.#freeSlots.length === 0;
    if (thinned) {
      this.#thin();
    }
    const start = this.#allocate(count, { mayThin: !thinned });
    const slot = this.#freeSlots.pop()!;
    this.#slotsUsed = Math.max(this.#slotsUsed, slot + 1);
    // A reused slot still has its last scan's row: hidden until this scan is placed
    this.#points.poses()!.fill(0, slot * POSE_FLOATS, (slot + 1) * POSE_FLOATS);
    this.#points.markPoses(slot, 1);
    const stored = this.#positions.subarray(start * 3, (start + count) * 3);
    const order = createTileOrder(positions);
    copyPositions(positions, order, stored);
    // Scans read back after a seek can be older than the newest: keep the list in age order
    const at = firstIndex(this.#scans, (other) => other.receiveTime > info.receiveTime);
    const scan: RingScan = {
      ...info,
      slot,
      start,
      count,
      order,
      tiles: this.#addTiles(createTileSpheres(stored)),
      unpaintedColors: unpaintedColors && inOrder(unpaintedColors, order, 4),
      paintedPoints: paintedPoints && inOrder(paintedPoints, order, 1),
      posedAt: undefined,
      failedAt: undefined,
      stride: this.#stride,
      pushedAt: performance.now(),
    };
    this.#scans.splice(at, 0, scan);
    this.#scansByStart.splice(this.#indexFrom(start), 0, scan);
    if (source) {
      this.#fieldNames = Object.keys(source.pointDetails(0) ?? {});
      this.#kept.keep(scan, source);
    }
    if (info.recordId != undefined) {
      this.#records.set(info.recordId, scan);
    }
    this.#livePoints += count;

    copyColors(colors, order, this.#colors.subarray(start * 4, (start + count) * 4));
    this.#writeSlots(scan);
    this.#writeTiles(scan);
    this.#markTiles(scan);
    if (this.#readFilterFields(scan, source)) {
      if (this.#gpu?.filter === this.#filter && this.#fitsShader(scan, this.#gpu?.shader)) {
        this.#moveToGpu(scan, { isStored: false });
        this.#points.markFields(start, count);
      } else {
        const known = filtered?.key === this.#filter?.key ? filtered?.mask : undefined;
        this.#applyFilter(scan, known && order ? maskInOrder(known, order) : known);
      }
    }
    // What the GPU found for the points that were here before means nothing
    this.#points.queueFilter(start, count, { showsAll: scan.isOnGpu !== true });
    this.#points.markRange(start, count);
  }

  /** Restore the layer colors, then optionally paint the currently visible part of each scan. */
  public recolor(
    paint?: (
      scan: RingScanInfo,
      positions: Float32Array,
      colors: Uint8Array,
      count: number,
      paintedPoints: Uint8Array,
    ) => void,
    { hideUnpainted = false }: { hideUnpainted?: boolean } = {},
  ): void {
    let edited = false;
    for (const scan of this.#scans) {
      if (!paint && !scan.unpaintedColors) {
        continue;
      }
      const { start, count } = scan;
      const colors = this.#colors.subarray(start * 4, (start + count) * 4);
      if (scan.unpaintedColors) {
        colors.set(scan.unpaintedColors);
      }
      if (paint) {
        scan.unpaintedColors ??= colors.slice();
        const paintedPoints = (scan.paintedPoints ??= new Uint8Array(count));
        paintedPoints.fill(0);
        paint(
          scan,
          this.#positions.subarray(start * 3, (start + count) * 3),
          colors,
          count,
          paintedPoints,
        );
        if (hideUnpainted) {
          applyCameraFallback(colors, scan.unpaintedColors, paintedPoints, { hide: true });
        }
      } else {
        scan.unpaintedColors = undefined;
        scan.paintedPoints = undefined;
      }
      edited = true;
    }
    if (edited) {
      this.#markAllColors();
    }
  }

  /** Changes visibility without losing the colors sampled when scans arrived. */
  public updateCameraFallback({ hide }: { hide: boolean }): void {
    for (const scan of this.#scans) {
      if (!hide && !scan.unpaintedColors) {
        continue;
      }
      const colors = this.#colors.subarray(scan.start * 4, (scan.start + scan.count) * 4);
      scan.unpaintedColors ??= colors.slice();
      applyCameraFallback(colors, scan.unpaintedColors, scan.paintedPoints, { hide });
      if (!hide && !scan.paintedPoints) {
        scan.unpaintedColors = undefined;
      }
    }
    this.#markAllColors();
  }

  /**
   * Thins the history until it plus `reservePoints` (the latest scan, drawn separately) fit in the
   * point budget, and goes back to a denser history once there is room for twice the points. A
   * latest scan bigger than the budget leaves no history.
   */
  public enforceLimits({
    maxPoints,
    reservePoints,
  }: {
    maxPoints: number;
    reservePoints: number;
  }): void {
    this.#maxPoints = maxPoints;
    while (this.#scans.length > 0 && this.#livePoints + reservePoints > maxPoints) {
      // Thinning can't make room next to a latest scan that alone fills the budget
      if (this.#scans.length > 1 && reservePoints < maxPoints) {
        this.#makeRoom(this.#livePoints + reservePoints - maxPoints);
      } else {
        this.#noteBudgetDrop(this.#scans.at(-1)!);
        this.#keepOnly(() => false);
      }
    }
    // Keep twice as many again once the whole window was taken at the current rate (so at most
    // once per decay time) and twice the history fits in half the limits, so this doesn't undo the
    // last thinning and flip back and forth
    const oldest = this.#scans[0];
    const roomFor = (used: number, limit: number) => used * 4 <= limit;
    if (!oldest) {
      this.#stride = 1;
    } else if (
      this.#stride > 1 &&
      oldest.stride <= this.#stride &&
      roomFor(this.#livePoints * 2 + reservePoints, Math.min(maxPoints, MAX_SET_POINTS) * 2) &&
      roomFor(this.#scans.length * 2, this.#limits.maxEntries * 2)
    ) {
      this.#stride /= 2;
    }
  }

  /**
   * Drops scans received before `expireTime`, and shrinks the buffers once the history needs far
   * less than they hold (e.g. after lowering the decay time).
   */
  public expire(expireTime: bigint): void {
    this.covered.clip({ from: expireTime });
    if (this.#expiredUntil == undefined || expireTime > this.#expiredUntil) {
      this.#expiredUntil = expireTime;
    }
    if (this.#scans.length > 0 && this.#scans[0]!.receiveTime < expireTime) {
      this.#keepOnly((scan) => scan.receiveTime >= expireTime);
    }
    if (this.#capacity > MIN_SHRINK_CAPACITY && this.#livePoints * SHRINK_BELOW < this.#capacity) {
      this.#resize(Math.ceil(this.#livePoints * GROWTH));
    }
  }

  /**
   * Places the scans for this frame. Each scan's row holds its pose in the fixed frame, which only
   * changes when transforms around its stamp do, so rows are (re)computed within a per-frame budget
   * instead of all every frame. Render ← fixed at the current time is this object's own transform.
   * Returns the frame and message time of a scan without a transform, or undefined when all
   * resolved.
   */
  public updatePoses(
    transformTree: Renderer["transformTree"],
    currentTime: bigint,
    renderFrameId: string,
    fixedFrameId: string,
    /** The tree is being filled again after a seek: scans placed before stay (see holdPoses) */
    { isTreePartial = false }: { isTreePartial?: boolean } = {},
  ): { frameId: string; messageTime: bigint } | undefined {
    const scans = this.#scans;
    const data = this.#points.poses()!;
    const key = transformsKey(transformTree, currentTime);
    const last = this.#lastKey;
    if (!last || last.version !== key.version || last.time !== key.time) {
      this.#epoch++;
      this.#lastKey = key;
    }
    const epoch = this.#epoch;
    let budget = POSE_REFRESH_BUDGET;
    let firstSlot = Infinity;
    let lastSlot = -1;
    let hasNewPoses = false;
    if (scans.length === 0) {
      this.#rowsOrigin = undefined; // the next scans may be far from the old ones
    }
    if (this.#rowsFrame !== fixedFrameId || this.#rebase) {
      // A new fixed frame (or origin) invalidates every row: place them all now, not over frames
      data.fill(0, 0, this.#slotsUsed * POSE_FLOATS);
      firstSlot = 0;
      lastSlot = this.#slotsUsed - 1;
      for (const scan of scans) {
        scan.posedAt = undefined;
        scan.failedAt = undefined;
      }
      this.#rowsFrame = fixedFrameId;
      this.#rowsOrigin = undefined;
      this.#rebase = false;
      budget = Infinity;
    }

    const place = (scan: RingScan) => {
      budget--;
      scan.isHeld = undefined;
      const o = scan.slot * POSE_FLOATS;
      firstSlot = Math.min(firstSlot, scan.slot);
      lastSlot = Math.max(lastSlot, scan.slot);
      const ok = transformTree.apply(
        tempPose,
        scan.pose,
        fixedFrameId,
        fixedFrameId,
        scan.frameId,
        scan.messageTime,
        scan.messageTime,
      );
      if (!ok) {
        // Retried once the transforms change, so it can't hold back the other scans' rows
        scan.posedAt = undefined;
        scan.failedAt = epoch;
        data.fill(0, o, o + POSE_FLOATS);
        return;
      }
      const p = tempPose.position;
      // Matrices are relative to the first placed scan, so they stay small in float32 even for
      // far-away (e.g. UTM) coordinates; this object carries the large offset in double precision
      const origin = (this.#rowsOrigin ??= new THREE.Vector3(p.x, p.y, p.z));
      // Only the newest scan counts: after a rebase it is the origin, and older scans of a long
      // window may well be farther away than that
      if (
        scan === scans[scans.length - 1] &&
        Math.hypot(p.x - origin.x, p.y - origin.y, p.z - origin.z) > REBASE_DISTANCE
      ) {
        this.#rebase = true;
      }
      const q = tempPose.orientation;
      tempPosition.set(p.x - origin.x, p.y - origin.y, p.z - origin.z);
      tempQuaternion.set(q.x, q.y, q.z, q.w);
      tempMatrix.compose(tempPosition, tempQuaternion, UNIT_SCALE);
      writePoseRows(data, o, tempMatrix);
      hasNewPoses ||= scan.posedAt == undefined;
      scan.posedAt = epoch;
      scan.failedAt = undefined;
    };
    const due = (scan: RingScan) =>
      scan.posedAt !== epoch && scan.failedAt !== epoch && !(isTreePartial && scan.isHeld === true);
    // Scans never tried first, newest first; then a few retries of ones still missing a transform,
    // in turns so each gets its chance
    const placeUntil = performance.now() + POSE_NEW_BUDGET_MS;
    for (let i = scans.length - 1; i >= 0; i--) {
      const scan = scans[i]!;
      // One that lost its place to another fixed frame stays hidden while transforms are missing
      if (scan.posedAt == undefined && scan.failedAt == undefined && due(scan)) {
        if (budget <= 0 && performance.now() >= placeUntil) {
          break;
        }
        place(scan);
      }
    }
    let retries = Math.min(budget, POSE_RETRY_BUDGET);
    let retryChecked = 0;
    for (; retryChecked < scans.length && retries > 0; retryChecked++) {
      const scan = scans[(this.#retryFrom + retryChecked) % scans.length]!;
      if (scan.posedAt == undefined && scan.failedAt != undefined && due(scan)) {
        place(scan);
        retries--;
      }
    }
    this.#retryFrom = scans.length > 0 ? (this.#retryFrom + retryChecked) % scans.length : 0;
    // Outdated rows: half the rest newest first, so a new scan placed with a transform that was
    // still clamped is corrected the next frame; the other half in turns, so old rows are rechecked
    let recent = Math.min(budget, POSE_REFRESH_BUDGET / 2);
    for (let i = scans.length - 1; i >= 0 && recent > 0; i--) {
      if (scans[i]!.posedAt != undefined && due(scans[i]!)) {
        place(scans[i]!);
        recent--;
      }
    }
    let checked = 0;
    for (; checked < scans.length && budget > 0; checked++) {
      const scan = scans[(this.#recheckFrom + checked) % scans.length]!;
      if (scan.posedAt != undefined && due(scan)) {
        place(scan);
      }
    }
    this.#recheckFrom = scans.length > 0 ? (this.#recheckFrom + checked) % scans.length : 0;
    if (lastSlot >= 0) {
      this.#points.markPoses(firstSlot, lastSlot - firstSlot + 1, { hasNew: hasNewPoses });
    }

    let missingFrame: { frameId: string; messageTime: bigint } | undefined;
    this.#posesPending = false;
    for (const scan of scans) {
      if (scan.posedAt == undefined && scan.failedAt != undefined) {
        // Still missing, whether or not this frame's retries reached it
        missingFrame ??= { frameId: scan.frameId, messageTime: scan.messageTime };
      }
      if (due(scan)) {
        this.#posesPending = true;
      }
    }

    const endmost = this.#scansByStart.at(-1);
    // One dispatch covers every live scan; points in free gaps are hidden by their slot
    this.#points.drawCount = endmost ? endmost.start + endmost.count : 0;
    this.#points.updateShapes();
    this.#points.hasHidden = scans.some(
      ({ mask, unpaintedColors }) => mask != undefined || unpaintedColors != undefined,
    );

    const renderFromFixed = transformTree.apply(
      tempPose,
      IDENTITY_POSE,
      renderFrameId,
      fixedFrameId,
      fixedFrameId,
      currentTime,
      currentTime,
    );
    const origin = this.#rowsOrigin;
    if (!renderFromFixed || !origin) {
      this.visible = false;
      return (
        missingFrame ??
        (renderFromFixed ? undefined : { frameId: fixedFrameId, messageTime: currentTime })
      );
    }
    for (const scan of scans) {
      const { object } = scan;
      if (!object) {
        continue;
      }
      this.#placeObject(scan);
      object.updateHighlight();
      if (scan.posedAt != undefined && isRecordingPlacement(object)) {
        recordLookup(
          object,
          scan.pose,
          renderFrameId,
          fixedFrameId,
          scan.frameId,
          currentTime,
          scan.messageTime,
        );
      }
    }
    const { position: p, orientation: q } = renderFromFixed;
    this.quaternion.set(q.x, q.y, q.z, q.w);
    this.position
      .copy(origin)
      .applyQuaternion(this.quaternion)
      .add(tempPosition.set(p.x, p.y, p.z));
    this.visible = true;
    return missingFrame;
  }

  /** Whether rows were left for later frames; the caller then asks for another frame */
  public posesPending(): boolean {
    return this.#posesPending;
  }

  /** Points [0, drawCount) the GPU walks each frame, for tests */
  public drawCount(): number {
    return this.#points.drawCount;
  }

  /** Buffer capacity in points, for tests */
  public capacity(): number {
    return this.#capacity;
  }

  /**
   * Zoom to Data bounds in this object's space: live, resolved scans placed by their matrices, as
   * the GPU draws them (the raw buffers hold scan-local and expired points).
   */
  #computeBounds = (box: THREE.Box3): void => {
    const positions = this.#positions;
    const d = this.#points.poses()!;
    for (const scan of this.#scans) {
      const o = scan.slot * POSE_FLOATS;
      if (d[o] === 0 && d[o + 1] === 0 && d[o + 2] === 0) {
        continue; // hidden: no transform (a rotation row is never zero)
      }
      readPoseRows(tempMatrix, d.subarray(o, o + POSE_FLOATS));
      const mask = this.#maskOf(scan);
      for (let i = scan.start * 3; i < (scan.start + scan.count) * 3; i += 3) {
        if (!isPointVisible(mask, i / 3 - scan.start)) {
          continue;
        }
        tempPoint.fromArray(positions, i).applyMatrix4(tempMatrix);
        if (Number.isFinite(tempPoint.x + tempPoint.y + tempPoint.z)) {
          box.expandByPoint(tempPoint);
        }
      }
    }
  };

  /**
   * Start of a free range of `count` points: after the newest scan, else at the start (space freed
   * by expired scans), else after all scans, else any other free gap, else in grown buffers, else
   * (at the budget) after packing the live scans, thinning or dropping first only as far as needed
   * (see below).
   */
  #allocate(count: number, { mayThin }: { mayThin: boolean }): number {
    const fits = (start: number) =>
      start + count <= this.#capacity && !this.#overlapsScan(start, count);
    const newest = this.#scans[this.#scans.length - 1];
    const next = newest ? newest.start + newest.count : 0;
    if (fits(next)) {
      return next;
    }
    if (fits(0)) {
      return 0;
    }
    const endmost = this.#scansByStart.at(-1);
    const end = endmost ? endmost.start + endmost.count : 0;
    if (fits(end)) {
      return end;
    }
    const gap = this.#findGap(count);
    if (gap != undefined) {
      return gap;
    }
    // A single scan bigger than the budget still fits; the budget only limits accumulation
    const maxCapacity = Math.min(MAX_SET_POINTS, Math.max(this.#maxPoints, count));
    if (this.#capacity < maxCapacity) {
      // Resizing packs live scans from 0, so the new scan goes right after them
      this.#resize(
        Math.min(
          maxCapacity,
          Math.max(Math.ceil(this.#capacity * GROWTH), this.#livePoints + count * 2),
        ),
      );
      if (this.#livePoints + count <= this.#capacity) {
        return this.#livePoints;
      }
    }
    // At the budget with no free range that fits: pack the live scans so the free space is one
    // range. Packing re-uploads every point, so first thin (once: each thinning halves the intake):
    // - if the scan won't fit even packed, as #makeRoom decides (thin, or drop the least)
    // - if it would, only when thinning brings the history under 3/4 of the buffers, so the next
    //   pack is far off; nothing is dropped for that
    // Whatever still doesn't fit is dropped below.
    if (mayThin && this.#scans.length > 1) {
      const over = this.#livePoints + count - this.#capacity;
      const early = this.#livePoints + count - Math.floor((this.#capacity * 3) / 4);
      if (over > 0) {
        this.#makeRoom(over);
      } else if (early > 0 && this.#thinnedPoints() >= early) {
        this.#thin();
      }
    }
    while (this.#scans.length > 0 && this.#livePoints + count > this.#capacity) {
      this.#makeRoom(this.#livePoints + count - this.#capacity, { thin: false });
    }
    this.#resize(this.#capacity);
    return this.#livePoints;
  }

  /** First free range of `count` points between live scans or after the last one */
  #findGap(count: number): number | undefined {
    let free = 0;
    for (const scan of this.#scansByStart) {
      if (scan.start - free >= count) {
        return free;
      }
      free = scan.start + scan.count;
    }
    return this.#capacity - free >= count ? free : undefined;
  }

  #overlapsScan(start: number, count: number): boolean {
    const at = this.#indexFrom(start);
    const before = this.#scansByStart[at - 1];
    const after = this.#scansByStart[at];
    return (
      (before != undefined && before.start + before.count > start) ||
      (after != undefined && after.start < start + count)
    );
  }

  /** Index in `#scansByStart` of the first scan whose points start at `start` or later */
  #indexFrom(start: number): number {
    return firstIndex(this.#scansByStart, (scan) => scan.start >= start);
  }

  /**
   * Reallocates the buffers at `capacity` points with the live scans packed from 0 in age order,
   * which also drops any gaps between them.
   */
  #resize(capacity: number): void {
    const positions = new Float32Array(capacity * 3);
    const colors = new Uint8Array(capacity * 4);
    // Two 16-bit slots per 32-bit word on the GPU, so round up to whole words
    const slots = new Uint16Array(Math.ceil(capacity / 2) * 2).fill(this.#hiddenSlot);
    this.#next = undefined;
    const gpu = this.#gpu;
    const perPoint = gpu ? storedFields(gpu.shader).length : 0;
    const fields = perPoint > 0 ? new Uint32Array(capacity * perPoint) : undefined;
    let next = 0;
    for (const scan of this.#scans) {
      const { start, count } = scan;
      positions.set(this.#positions.subarray(start * 3, (start + count) * 3), next * 3);
      colors.set(this.#colors.subarray(start * 4, (start + count) * 4), next * 4);
      if (gpu?.fields && fields) {
        const words = gpu.fields.subarray(start * perPoint, (start + count) * perPoint);
        fields.set(words, next * perPoint);
      }
      scan.start = next;
      next += count;
    }
    this.#scansByStart = [...this.#scans];
    this.#packedAt = performance.now();
    this.#capacity = capacity;
    this.#positions = positions;
    this.#colors = colors;
    this.#slots = slots;
    for (const scan of this.#scans) {
      this.#writeSlots(scan);
      this.#writeTiles(scan);
    }
    // New arrays are uploaded in full on first use
    this.#points.setArrays(positions, colors, slots);
    this.#points.markTiles(0, this.#points.tileCount);
    if (gpu) {
      gpu.fields = fields;
      this.#points.setFilter(gpu.shader, { fields, cpuMask: () => undefined });
      this.#queueAll();
    }
    // A pick before the next frame must not draw the old order
    this.#points.updateShapes();
  }

  /**
   * Frees points toward a `deficit`: thins when that frees enough, or at least a quarter of the
   * points (callers repeat until the deficit is gone). Thinning keeps the newest scan and every other
   * one, so a few large scans can keep it from freeing much; then the smallest scan that alone
   * covers the deficit is dropped (or the largest, if none does), which loses the least history.
   * Such drops are reported (see budgetEvictedUntil).
   */
  #makeRoom(deficit: number, { thin = true }: { thin?: boolean } = {}): void {
    const thinned = this.#thinnedPoints();
    if (thin && (thinned >= deficit || thinned * 4 >= this.#livePoints)) {
      this.#thin();
      return;
    }
    let drop = this.#scans[0]!;
    for (const scan of this.#scans) {
      const covers = scan.count >= deficit;
      const dropCovers = drop.count >= deficit;
      if (
        covers ? !dropCovers || scan.count < drop.count : !dropCovers && scan.count > drop.count
      ) {
        drop = scan;
      }
    }
    this.#scans.splice(this.#scans.indexOf(drop), 1);
    this.#noteBudgetDrop(drop);
    this.#free(drop);
  }

  /** Points that #thin() would free */
  #thinnedPoints(): number {
    let points = 0;
    for (let i = this.#scans.length - 2; i >= 0; i -= 2) {
      points += this.#scans[i]!.count;
    }
    return points;
  }

  /** Drops every other scan, keeping the newest, and keeps 1 in twice as many pushed from now on */
  #thin(): void {
    const newest = this.#scans.length - 1;
    this.#stride *= 2;
    this.#keepOnly((_scan, i) => (newest - i) % 2 === 0);
    for (const scan of this.#scans) {
      scan.stride = Math.max(scan.stride * 2, this.#stride);
    }
  }

  /** Frees the other scans at once: taking many out of a long list one by one takes seconds */
  #keepOnly(isKept: (scan: RingScan, index: number) => boolean): void {
    const byStart = this.#scansByStart;
    this.#scansByStart = [];
    const freed = new Set<RingScan>();
    this.#scans = this.#scans.filter((scan, i) => {
      if (isKept(scan, i)) {
        return true;
      }
      this.#free(scan);
      freed.add(scan);
      return false;
    });
    this.#scansByStart = freed.size > 0 ? byStart.filter((scan) => !freed.has(scan)) : byStart;
  }

  /** Remembers the newest scan dropped for the budget (drops aren't always in age order) */
  #noteBudgetDrop(scan: RingScan): void {
    if (this.#budgetEvictedUntil == undefined || scan.receiveTime > this.#budgetEvictedUntil) {
      this.#budgetEvictedUntil = scan.receiveTime;
    }
  }

  #free(scan: RingScan): void {
    if (scan.recordId != undefined) {
      this.#records.delete(scan.recordId);
    }
    this.#kept.release(scan);
    scan.object?.dispose();
    scan.object = undefined;
    this.#livePoints -= scan.count;
    this.#scansByStart.splice(this.#indexFrom(scan.start), 1);
    this.#slots.fill(this.#hiddenSlot, scan.start, scan.start + scan.count);
    this.#points.markSlots(scan.start, scan.count);
    this.#freeSlots.push(scan.slot);
    for (const tile of scan.tiles) {
      this.#tiles.fill(0, tile * TILE_WORDS, (tile + 1) * TILE_WORDS);
      this.#freeTiles.push(tile);
    }
    this.#markTiles(scan);
  }
}
