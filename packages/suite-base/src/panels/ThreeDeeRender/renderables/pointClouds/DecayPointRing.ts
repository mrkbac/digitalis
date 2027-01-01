// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import {
  packPointFields,
  type PointFrames,
  type PointLayout,
  type PointMask,
} from "@digitalis/message-path";

import { BaseUserData, PickedPart, Renderable } from "../../Renderable";
import type { Renderer } from "../../Renderer";
import { sameBytes } from "../../math";
import { isRecordingPlacement, recordLookup } from "../../placement";
import { makePose, Pose } from "../../transforms";
import type { HistoryLimits } from "../pointExtensionUtils";
import { type ColorRamp, ColorRamps, joinRanges, PointWords, type ValueRange } from "./ColorRamps";
import { applyStyle, DecayScan } from "./DecayScan";
import { storedFields, storedKey, writeStoredFields } from "./PointMaskPass";
import { firstIndex, PointPage, type StoredScan } from "./PointPage";
import { MAX_SET_POINTS } from "./PointRaster";
import { POSE_FLOATS, PointColorEncoding, PointShape, RasterPoints } from "./RasterPoints";
import { KeptSources, ScanSource } from "./ScanSource";
import { createOrigins, OWN_ORIGIN, setOrigin } from "./SpeedArrows";
import { TimeSpans } from "./TimeSpans";
import { applyCameraFallback, convertPointColorEncoding } from "./cameraColor";
import type { FilterShader, ShaderFields } from "./filterShader";
import { isPointVisible, scanFilterMask, shaderFieldsOf, type PointFilter } from "./pointFilter";
import {
  fitsShaderFrames,
  FRAME_FLOATS,
  isSameFrames,
  writeFrames,
  type FindFrames,
} from "./pointFrames";
import { copyPositions, createTileOrder, createTileSpheres } from "./scanTiles";
import { addRange } from "./uploadRanges";

/** One accumulated scan */
type RingScan = StoredScan & {
  recordId?: string;
  receiveTime: bigint;
  messageTime: bigint;
  frameId: string;
  /** The message's own pose in its frame */
  pose: Pose;
  /** The message's number of each stored point, see `createTileOrder` */
  order: Uint32Array | undefined;
  /** Layer colors before camera paint, held only for scans that are painted. */
  unpaintedColors?: Uint8Array;
  paintedPoints?: Uint8Array;
  /** The `RingColoring.key` its colors were made with */
  colorKey?: string;
  /** What its colors are: finished ones, or values to color with a ramp */
  words: PointWords;
  /** The range of its values */
  range?: ValueRange;
  /** The `PointFilter.key` that chose the points to draw */
  filterKey?: string;
  /** The points a filter on the GPU shows, once the CPU had to know */
  gpuMask?: { filter: PointFilter; mask: PointMask | undefined };
  /** The frames `names` of the filter, as of the transforms its place was last computed with */
  frames?: { names: readonly string[]; found: PointFrames };
  /** The frames of `RingColoring.frames` when it was colored */
  colorFrames?: PointFrames;
  /** The `RingArrows.key` its speeds were read with */
  speedKey?: string;
  /** The frames of `RingArrows.frames` then */
  speedFrames?: PointFrames;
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

/** What only the renderable that decoded a scan knows of it */
type PushedScan = {
  source?: ScanSource;
  /** The mask it was drawn with as the latest scan, and that filter's key */
  filtered?: { mask: PointMask | undefined; key: string | undefined };
  /** If the points have values in place of colors */
  range?: ValueRange;
  /** The frames that it was colored in, maybe among others */
  colorFrames?: PointFrames;
};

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
/**
 * The same (ms) to color older scans again after the coloring changed. Where frames take long
 * anyway, it is a quarter of their time, so that slow devices don't need many of them.
 */
const COLOR_BUDGET_MS = { min: 8, max: 30 };
/** The same (ms) to read the speeds of older scans */
const SPEED_BUDGET_MS = 4;
/** How full a history read again may get at most, for the guess whether it could be denser */
const DENSER_MARGIN = 0.9;
/** Rows are rebased once the newest scan is this far (m) from their origin, to keep float32 precise */
const REBASE_DISTANCE = 1_000;
const IDENTITY_POSE = makePose();

/** How the layer colors its scans, for scans that were colored before it changed */
export type RingColoring = {
  /** The same for colorings that give the same colors, or the same values if there is a ramp */
  key: string;
  /** The colors for `range`s of values */
  ramp?: ColorRamp;
  /** Whether it takes the message of a scan, not only its positions */
  needsSource: boolean;
  /** Shows only the points a camera painted */
  hidesUnpainted?: boolean;
  /** Other frames it depends on, so that scans change with the transforms */
  frames?: readonly string[];
  /**
   * RGBA of each point of a scan, or a float32 value of each and their range, only valid until the
   * next call. The points are in the order of the message. Undefined if the scan can't be colored
   * so: it keeps its colors.
   */
  colorsOf: (
    scan: RingScanInfo,
    source: ScanSource | undefined,
    positions: () => Float32Array,
    frames: PointFrames,
  ) => { colors: Uint8Array; range?: ValueRange } | undefined;
};

/** How the layer shows the speeds of points */
export type RingArrows = {
  /** The same for the same speeds */
  key: string;
  /** See SpeedArrows */
  seconds: number;
  /** The frame at whose origin the sensor is, if it is not the points' own */
  originFrame?: string;
  /** Other frames the speeds depend on, so that scans change with the transforms */
  frames: readonly string[];
  /** The speed of each point in the order of the message, undefined if it has none */
  speedsOf: (source: ScanSource, frames: PointFrames) => ArrayLike<number> | undefined;
};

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

/** Undoes `inOrder` for positions */
function positionsOfMessage(stored: Float32Array, order: Uint32Array | undefined): Float32Array {
  if (!order) {
    return stored;
  }
  const out = new Float32Array(stored.length);
  for (let i = 0, from = 0; i < order.length; i++, from += 3) {
    const to = order[i]! * 3;
    out[to] = stored[from]!;
    out[to + 1] = stored[from + 1]!;
    out[to + 2] = stored[from + 2]!;
  }
  return out;
}

function maskInOrder(mask: PointMask, order: Uint32Array): PointMask {
  const out = new Uint32Array(Math.ceil(order.length / 32));
  for (let i = 0; i < order.length; i++) {
    const from = order[i]!;
    out[i >>> 5]! |= ((mask[from >>> 5]! >>> (from & 31)) & 1) << (i & 31);
  }
  return out;
}

/** The mask of a scan whose points are stored in `order` */
function storedFilterMask(
  filter: PointFilter,
  positions: Float32Array,
  fields: PointLayout | undefined,
  frames: PointFrames,
  order: Uint32Array | undefined,
): PointMask | undefined {
  if (!order || !filter.readsByIndex) {
    return scanFilterMask(filter, positions, fields, frames);
  }
  const back = new Uint32Array(order.length);
  for (let i = 0; i < order.length; i++) {
    back[order[i]!] = i;
  }
  const mask = scanFilterMask(
    filter,
    positionsOfMessage(positions, order),
    fields && layoutInOrder(fields, back),
    frames,
  );
  return mask && maskInOrder(mask, order);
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
/**
 * Points of a page, so that the default limit takes one, and its positions (12 bytes each) fit in
 * the 128 MB that every GPU can bind
 */
const PAGE_POINTS = 10_000_000;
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
  #scans: RingScan[] = [];
  readonly #records = new Map<string, RingScan>();
  #expiredUntil: bigint | undefined;
  /** How new scans are colored; older ones follow in `updateColors` */
  #coloring: RingColoring | undefined;
  /** Whether scans wait for their turn in `updateColors` */
  #colorsPending = false;
  #hasFoundFrame = false;
  /** Where the next frame goes on, counted from the newest scan */
  #colorFrom = 0;
  /** When a frame colored scans last (performance.now()), while there are more */
  #coloredAt: number | undefined;
  readonly #ramps: ColorRamps;
  /** The range of the values of all scans, undefined if it must be determined again */
  #range: ValueRange | undefined;
  /** The range of the latest scan's values in the last frame */
  #latestRange: ValueRange | undefined;
  #filter: PointFilter | undefined;
  /**
   * The filter of the scans that are filtered on the GPU. It can be an older one than `#filter`:
   * scans keep it until it is their turn.
   */
  #gpu: { filter: PointFilter; shader: FilterShader } | undefined;
  /** Scans whose fields for the next filter on the GPU are written, over several frames */
  #next: { key: string; scans: Set<RingScan> } | undefined;
  /** Whether the last frame's budget ran out before every scan had the filter */
  #filterPending = false;
  /** Where the next frame goes on, counted from the newest scan */
  #filterFrom = 0;
  #freeSlots: number[];
  /** The first page's point set, which has the poses of all scans */
  readonly #points: RasterPoints;
  /** Where the points are; the first one always stays */
  #pages: PointPage[];
  readonly #pagePoints: number;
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
  readonly #findFrames: FindFrames;
  /** The frames of the filter on the GPU for each slot, see PointMaskBuffers */
  #frameRows: THREE.StorageBufferAttribute | undefined;
  #arrows: RingArrows | undefined;
  /** Where the sensor was in each scan, while there are arrows */
  #origins: THREE.StorageBufferAttribute | undefined;
  /** Whether scans wait for their turn in `updateSpeeds` */
  #speedsPending = false;
  /** Names of the values the points of the last scan had */
  #fieldNames: readonly string[] = [];
  public constructor(
    topic: string,
    style: RingStyle,
    limits: HistoryLimits,
    {
      kept = new KeptSources(),
      readSource,
      findFrames = () => new Map(),
      pagePoints = Math.min(PAGE_POINTS, MAX_SET_POINTS),
    }: {
      /** Shared by the rings of a layer, so that it bounds their memory together */
      kept?: KeptSources;
      readSource?: ReadScanSource;
      /** Finds the other frames that a filter compares in */
      findFrames?: FindFrames;
      /** Points of a page, for tests */
      pagePoints?: number;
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
    this.#findFrames = findFrames;
    this.#maxPoints = limits.maxPoints;
    this.#hiddenSlot = limits.maxEntries;
    this.#freeSlots = Array.from(
      { length: limits.maxEntries },
      (_, i) => limits.maxEntries - 1 - i,
    );
    this.#ramps = new ColorRamps(limits.maxEntries + 1);
    this.#points = new RasterPoints(`${topic}:PointCloud:decay`, {
      scanSlots: limits.maxEntries,
      ramps: this.#ramps,
    });
    this.#points.userData.computeBounds = this.#computeBounds;
    this.add(this.#points);
    this.#pages = [new PointPage(this.#points, this.#hiddenSlot)];
    this.#pagePoints = pagePoints;
    this.setStyle(style);
    this.visible = false;
  }

  /** The first drawn point set, the only one up to PAGE_POINTS */
  public points(): RasterPoints {
    return this.#points;
  }

  /** All drawn point sets */
  public pages(): RasterPoints[] {
    return this.#pages.map(({ points }) => points);
  }

  public override dispose(): void {
    // A disposed ring can stay reachable (e.g. as the selection), so drop the point arrays too
    for (const scan of this.#scans) {
      this.#kept.release(scan);
      scan.object?.dispose();
    }
    this.#scans = [];
    this.#records.clear();
    this.#livePoints = 0;
    for (const page of this.#pages.toReversed()) {
      page.dispose();
    }
    this.#gpu = undefined;
    this.#next = undefined;
    this.#dropFrameRows();
    this.#origins?.dispose();
    super.dispose();
  }

  /**
   * How scans pushed from now on are colored. The ones it already holds follow in `updateColors`;
   * ones whose message is needed but gone keep their colors until they are pushed again.
   */
  public setColoring(coloring: RingColoring): void {
    if (coloring.key !== this.#coloring?.key) {
      this.#colorFrom = 0;
      this.#colorsPending = this.#scans.length > 0;
      this.#keepOldValues(coloring.key);
    }
    this.#coloring = coloring;
  }

  /** Scans that wait for values for the next coloring keep the look of their current ones */
  #keepOldValues(nextKey: string): void {
    const scans = this.#scans.filter(({ words }) => words !== PointWords.Color);
    // Values of the coloring before the current one have no ramp of their own anymore
    for (const scan of scans) {
      if (scan.words === PointWords.OldValue && scan.colorKey !== nextKey) {
        this.#finishColors(scan);
      }
    }
    if (scans.some(({ words }) => words === PointWords.Value)) {
      this.#ensureRamp();
      this.#ramps.keepRamp(this.#style.encoding);
    }
    for (const scan of scans) {
      if (scan.words !== PointWords.Color) {
        const isCurrent = scan.colorKey === nextKey;
        this.#setWords(scan, isCurrent ? PointWords.Value : PointWords.OldValue, scan.range);
      }
    }
  }

  #setWords(scan: RingScan, words: PointWords, range: ValueRange | undefined): void {
    scan.words = words;
    scan.range = range;
    this.#range = undefined;
    this.#ramps.setWords(words, scan.slot);
  }

  /** For values that came since the last frame, which would otherwise have no colors yet */
  #ensureRamp(): void {
    if (!this.#range) {
      this.updateRamp(this.#latestRange);
    }
  }

  /** Gives points the colors that their values are drawn in. Call `#ensureRamp` first, once. */
  #finishColors(scan: RingScan): void {
    if (scan.words !== PointWords.Color) {
      const stored = scan.page.colorsOf(scan);
      stored.set(this.#ramps.colorsOf(stored, scan.words));
      this.#setWords(scan, PointWords.Color, undefined);
      scan.colorKey = undefined;
      scan.page.points.markColors(scan.start, scan.count);
    }
  }

  /** The RGBA that a scan's points are drawn in, possibly a copy */
  public drawnColorsOf(scan: StoredScan & { words: PointWords }): Uint8Array {
    return this.#ramps.colorsOf(scan.page.colorsOf(scan), scan.words);
  }

  /**
   * Colors values from the lowest to the highest of all scans, `latest` included, which is drawn
   * separately. Call every frame. Returns that range.
   */
  public updateRamp(latest: ValueRange | undefined): ValueRange | undefined {
    this.#latestRange = latest;
    const ramp = this.#coloring?.ramp;
    if (!ramp) {
      return latest;
    }
    this.#range ??= joinRanges(
      this.#scans.flatMap(({ words, range }) =>
        words === PointWords.Value && range ? [range] : [],
      ),
    );
    const range = latest ? joinRanges([this.#range, latest]) : this.#range;
    if (this.#ramps.setRamp(ramp, range)) {
      for (const { object } of this.#scans) {
        object?.updatePoints();
      }
    }
    return range;
  }

  /** Colors scans that still have other colors, within a budget per frame, the newest first */
  public updateColors(limitMs?: number): void {
    const coloring = this.#coloring;
    if (!coloring || !this.#colorsPending) {
      return;
    }
    this.#colorsPending = false;
    const start = performance.now();
    const { min, max } = COLOR_BUDGET_MS;
    const frameMs = start - (this.#coloredAt ?? start);
    const budgetMs = limitMs ?? THREE.MathUtils.clamp(frameMs / 4, min, max);
    this.#coloredAt = undefined;
    const scans = this.#scans;
    // Scans take turns, so that a color that changes every frame reaches all of them
    for (let checked = 0; checked < scans.length; checked++) {
      const at = (this.#colorFrom + checked) % scans.length;
      const scan = scans[scans.length - 1 - at]!;
      if (scan.colorKey === coloring.key || (coloring.needsSource && !scan.source)) {
        continue;
      }
      if (performance.now() - start >= budgetMs) {
        this.#colorFrom = at;
        this.#colorsPending = true;
        this.#coloredAt = start;
        return;
      }
      const positions = () => positionsOfMessage(scan.page.positionsOf(scan), scan.order);
      scan.colorFrames = this.#findFrames(scan, coloring.frames ?? []);
      const colors = coloring.colorsOf(scan, scan.source, positions, scan.colorFrames);
      if (colors?.colors.length === scan.count * 4) {
        this.#setColors(scan, colors);
      } else {
        this.#finishColors(scan);
      }
      scan.colorKey = coloring.key;
    }
  }

  /** Those of `frames` that the colors depend on */
  #colorFramesIn(frames: PointFrames | undefined): PointFrames {
    const names = this.#coloring?.frames ?? [];
    return new Map([...(frames ?? [])].filter(([name]) => names.includes(name)));
  }

  /** Whether scans still wait for their turn in `updateColors` */
  public colorsPending(): boolean {
    return this.#colorsPending;
  }

  /** Whether a scan it holds has the colors of the current settings */
  public hasCurrentColors(recordId: string): boolean {
    return this.#records.get(recordId)?.colorKey === this.#coloring?.key;
  }

  /** Changes the layer colors of a scan, given in the order of the message */
  #setColors(scan: RingScan, { colors, range }: { colors: Uint8Array; range?: ValueRange }): void {
    const { page, start, count, order, paintedPoints } = scan;
    const stored = page.colorsOf(scan);
    this.#setWords(scan, range ? PointWords.Value : PointWords.Color, range);
    if (scan.unpaintedColors) {
      const unpainted = new Uint8Array(count * 4);
      copyColors(colors, order, unpainted);
      scan.unpaintedColors = unpainted;
      for (let i = 0, c = 0; i < count; i++, c += 4) {
        if (paintedPoints?.[i] !== 1) {
          stored[c] = unpainted[c]!;
          stored[c + 1] = unpainted[c + 1]!;
          stored[c + 2] = unpainted[c + 2]!;
        }
        stored[c + 3] = unpainted[c + 3]!;
      }
      if (this.#coloring?.hidesUnpainted === true) {
        applyCameraFallback(stored, unpainted, paintedPoints, { hide: true });
      }
    } else {
      copyColors(colors, order, stored);
    }
    page.points.markColors(start, count);
    scan.object?.updatePoints();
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
      this.#coloring?.key !== decodeKey ||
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
      this.#livePoints * growth + reservePoints > this.#maxPoints * DENSER_MARGIN ||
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
    const page = this.#pages.find(
      ({ points }) => points === object || points === object.parent, // cubes are its children
    );
    const scan =
      index != undefined && page && page.packedAt <= drawnAt
        ? (page.scanAt(index) as RingScan | undefined)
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
                positions: scan.page.positionsOf(scan),
                colors: () => this.drawnColorsOf(scan),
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
   * so playback pays nothing) the same points and, unless the coloring changed since, colors. Distinct records can share both times,
   * e.g. the segments of one sweep published together.
   */
  public holds(
    receiveTime: bigint,
    messageTime: bigint,
    positions: Float32Array,
    colors: Uint8Array,
  ): boolean {
    return this.#find(receiveTime, messageTime, positions, colors) != undefined;
  }

  #find(
    receiveTime: bigint,
    messageTime: bigint,
    positions: Float32Array,
    colors: Uint8Array,
  ): RingScan | undefined {
    let at = firstIndex(this.#scans, (scan) => scan.receiveTime >= receiveTime);
    for (; this.#scans[at]?.receiveTime === receiveTime; at++) {
      const scan = this.#scans[at]!;
      if (
        scan.messageTime === messageTime &&
        scan.count * 3 === positions.length &&
        sameBytes(scan.page.positionsOf(scan), inOrder(positions, scan.order, 3)) &&
        // Colors in other frames change with the transforms
        (scan.colorKey !== this.#coloring?.key ||
          (this.#coloring?.frames ?? []).length > 0 ||
          sameBytes(
            scan.unpaintedColors ?? scan.page.colorsOf(scan),
            inOrder(colors, scan.order, 4),
          ))
      ) {
        return scan;
      }
    }
    return undefined;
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
    this.#style = style;
    if (preserveColors && this.#points.encoding !== style.encoding) {
      this.#ramps.convertOld(style.encoding);
      for (const scan of this.#scans) {
        if (scan.words !== PointWords.Color) {
          continue;
        }
        convertPointColorEncoding(scan.page.colorsOf(scan), style.encoding);
        scan.colorKey = undefined; // rounded, so not what a new one would have
        if (scan.unpaintedColors) {
          scan.unpaintedColors = scan.unpaintedColors.slice();
          convertPointColorEncoding(scan.unpaintedColors, style.encoding);
        }
      }
      this.#markAllColors();
    }
    for (const { points } of this.#pages) {
      applyStyle(points, style);
    }
    for (const { object } of this.#scans) {
      object?.updateStyle();
    }
  }

  #markAllColors(): void {
    for (const { points } of this.#pages) {
      points.markAllColors();
    }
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
        scan.frames = undefined;
        if (scan.isOnGpu === true) {
          scan.isOnGpu = false;
          scan.filterKey = undefined;
          scan.object?.updatePoints();
        }
      }
      this.#stopGpu();
    } else if (
      this.#canStartGpu(filter) &&
      this.#scans.every((scan) => this.#hasFilterFields(scan))
    ) {
      this.#startGpu(filter);
    }
  }

  #stopGpu(): void {
    this.#gpu = undefined;
    this.#next = undefined;
    for (const page of this.#pages) {
      page.fields = undefined;
      page.nextFields = undefined;
      page.points.setMask(undefined);
    }
    this.#dropFrameRows();
  }

  #dropFrameRows(): void {
    this.#frameRows?.dispose();
    this.#frameRows = undefined;
    for (const page of this.#pages) {
      page.frames = undefined;
    }
  }

  /** Room for the frames that `shader` reads, for every slot */
  #fitFrameRows({ frames }: FilterShader): void {
    const size = frames.length * FRAME_FLOATS * (this.#limits.maxEntries + 1);
    if (size === (this.#frameRows?.array.length ?? 0)) {
      return;
    }
    this.#dropFrameRows();
    if (size > 0) {
      this.#frameRows = new THREE.StorageBufferAttribute(new Float32Array(size), 4);
      for (const page of this.#pages) {
        page.frames = this.#frameRows;
      }
    }
  }

  #writeFrameRows(scan: RingScan, shader: FilterShader): void {
    const rows = this.#frameRows;
    if (rows) {
      const size = shader.frames.length * FRAME_FLOATS;
      const at = scan.slot * size;
      const out = (rows.array as Float32Array).subarray(at, at + size);
      writeFrames(shader, this.#framesOf(scan), out);
      addRange(rows, at, size);
    }
  }

  /** The other frames that the filter compares a scan in */
  #framesOf(scan: RingScan): PointFrames {
    const names = this.#filter?.frames ?? [];
    if (scan.frames?.names.join("\n") !== names.join("\n")) {
      scan.frames = { names, found: this.#findFrames(scan, names) };
    }
    return scan.frames.found;
  }

  /** Filters and colors a scan, and reads its speeds, again if the transforms around it changed */
  #updateFrames(scan: RingScan): void {
    const { key, frames: colorFrames = [] } = this.#coloring ?? {};
    if (colorFrames.length > 0 && scan.colorKey === key) {
      const found = this.#findFrames(scan, colorFrames);
      if (!isSameFrames(found, scan.colorFrames ?? new Map())) {
        // It takes its turn in the next `updateColors`
        scan.colorKey = undefined;
        this.#colorsPending = true;
      }
    }
    const speedFrames = this.#arrows?.frames ?? [];
    if (
      scan.speedFrames &&
      speedFrames.length > 0 &&
      !isSameFrames(this.#findFrames(scan, speedFrames), scan.speedFrames)
    ) {
      // It takes its turn in the next `updateSpeeds`
      scan.speedKey = undefined;
      this.#speedsPending = true;
    }
    const { frames, isOnGpu } = scan;
    const filter = this.#filter;
    if (!frames || !filter || frames.names.length === 0) {
      return;
    }
    const found = this.#findFrames(scan, frames.names);
    if (isSameFrames(found, frames.found)) {
      return;
    }
    this.#hasFoundFrame ||= found.size > frames.found.size;
    frames.found = found;
    if (isOnGpu === true && scan.filterKey === filter.key && this.#gpu?.filter === filter) {
      if (this.#fitsShader(scan, this.#gpu.shader)) {
        this.#moveToGpu(scan, { isStored: true });
        scan.page.points.queueFilter(scan.start, scan.count);
        return;
      }
    }
    // It takes its turn in the next `updateFilter`
    scan.filterKey = undefined;
    this.#filterPending = true;
  }

  /** Whether a transform that the filter of a scan was missing has come since the last call */
  public takeFoundFrame(): boolean {
    const hasFound = this.#hasFoundFrame;
    this.#hasFoundFrame = false;
    return hasFound;
  }

  /** The first scan without a transform to a frame that the filter or color needs */
  public missingFrame(): (RingScanInfo & { missing: string }) | undefined {
    for (const scan of this.#scans) {
      const { frames, colorFrames, colorKey } = scan;
      const missing =
        frames?.names.find((name) => !frames.found.has(name)) ??
        (colorFrames && colorKey === this.#coloring?.key
          ? this.#coloring?.frames?.find((name) => !colorFrames.has(name))
          : undefined);
      if (missing != undefined) {
        return { ...scan, missing };
      }
    }
    return undefined;
  }

  /** The newest scan, if it has no transform to a frame that its arrows need */
  public missingArrowFrame(): (RingScanInfo & { missing: string }) | undefined {
    const scan = this.#scans.at(-1);
    if (!scan || !this.#arrows) {
      return undefined;
    }
    const { originFrame, frames } = this.#arrows;
    const needed = originFrame == undefined ? frames : [originFrame, ...frames];
    const found = this.#findFrames(scan, needed);
    const missing = needed.find((name) => !found.has(name));
    return missing != undefined ? { ...scan, missing } : undefined;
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
      for (const page of this.#pages) {
        page.nextFields = new Uint32Array(page.capacity * perPoint);
      }
      this.#next = { key, scans: new Set() };
    }
    const { scans } = this.#next;
    for (const scan of this.#scans) {
      if (!scans.has(scan) && scan.filterFields && this.#fitsShader(scan, shader)) {
        if (performance.now() >= until) {
          return false;
        }
        const { page, start, count, filterFields } = scan;
        const words = page.nextFields!.subarray(start * perPoint, (start + count) * perPoint);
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
        scan.page.writeSlots(scan);
        scan.page.points.markSlots(scan.start, scan.count);
      }
    }
    const perPoint = storedFields(shader).length;
    const next = this.#next?.key === storedKey(shader) ? this.#next : undefined;
    this.#next = undefined;
    this.#gpu = { filter, shader };
    this.#fitFrameRows(shader);
    for (const page of this.#pages) {
      const size = page.capacity * perPoint;
      if (!isSame) {
        page.fields = size > 0 ? ((next && page.nextFields) ?? new Uint32Array(size)) : undefined;
      }
      page.nextFields = undefined;
      page.points.setFilter(shader, {
        fields: page.fields,
        frames: page.frames,
        cpuMask: () => undefined,
      });
    }
    for (const scan of this.#scans) {
      if (this.#fitsShader(scan, shader)) {
        const isStored = isSame ? scan.isOnGpu === true : next?.scans.has(scan) === true;
        this.#moveToGpu(scan, { isStored });
        if (isSame && !isStored) {
          scan.page.points.markFields(scan.start, scan.count); // a new array is uploaded in full
        }
      }
    }
    for (const page of this.#pages) {
      page.queueAll();
    }
  }

  /** Lets the GPU test a scan whose fields are known, once it is queued */
  #moveToGpu(scan: RingScan, { isStored }: { isStored: boolean }): void {
    const { filter, shader } = this.#gpu!;
    const { page, start, count, filterFields } = scan;
    const { fields } = page;
    const perPoint = storedFields(shader).length;
    if (!isStored && fields && filterFields) {
      const words = fields.subarray(start * perPoint, (start + count) * perPoint);
      writeStoredFields(shader, filterFields.layout, words);
    }
    this.#writeFrameRows(scan, shader);
    scan.isOnGpu = true;
    scan.filterKey = filter.key;
    scan.gpuMask = undefined;
    if (scan.mask) {
      scan.mask = undefined;
      page.writeSlots(scan);
      page.points.markSlots(start, count);
    }
    scan.object?.updatePoints();
  }

  /** The points of a scan that are drawn, all if undefined */
  #maskOf(scan: RingScan): PointMask | undefined {
    const gpu = this.#gpu;
    if (scan.isOnGpu !== true || !gpu) {
      return scan.mask;
    }
    if (scan.gpuMask?.filter !== gpu.filter) {
      const positions = scan.page.positionsOf(scan);
      const found = scan.frames?.found ?? new Map();
      const mask = scanFilterMask(gpu.filter, positions, scan.filterFields?.layout, found);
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
        scan.page.points.markFields(scan.start, scan.count);
        scan.page.points.queueFilter(scan.start, scan.count);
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
      this.#stopGpu();
    }
  }

  /**
   * Shows arrows for the speeds of points, or none. The scans it already holds follow in
   * `updateSpeeds`; ones whose message is gone have none until `readSpeeds` gets it again.
   */
  public setArrows(arrows: RingArrows | undefined): void {
    const last = this.#arrows;
    this.#arrows = arrows;
    if (!arrows) {
      if (last) {
        for (const page of this.#pages) {
          page.setArrows(undefined);
        }
        for (const scan of this.#scans) {
          scan.speedKey = undefined;
        }
        this.#origins?.dispose();
        this.#origins = undefined;
      }
      return;
    }
    if (!this.#origins) {
      this.#origins = createOrigins(this.#limits.maxEntries + 1);
      for (const page of this.#pages) {
        page.setArrows(this.#origins);
      }
    }
    for (const page of this.#pages) {
      this.#styleArrows(page);
    }
    if (!last || last.originFrame !== arrows.originFrame) {
      for (const scan of this.#scans) {
        this.#placeSensor(scan);
      }
    }
    this.#speedsPending ||= last?.key !== arrows.key;
  }

  #styleArrows({ points }: PointPage): void {
    const drawn = points.speedArrows();
    if (drawn && this.#arrows) {
      drawn.setSeconds(this.#arrows.seconds);
      drawn.testsAlpha = this.#coloring?.hidesUnpainted === true;
    }
  }

  #placeSensor(scan: RingScan): void {
    const frame = this.#arrows?.originFrame;
    if (this.#origins) {
      const rows = frame == undefined ? OWN_ORIGIN : this.#findFrames(scan, [frame]).get(frame);
      setOrigin(this.#origins, scan.slot, rows);
    }
  }

  /** Reads the speeds of scans that don't have the current ones, the newest first */
  public updateSpeeds(budgetMs = SPEED_BUDGET_MS): void {
    if (!this.#speedsPending) {
      return;
    }
    this.#speedsPending = false;
    const until = performance.now() + budgetMs;
    for (let i = this.#scans.length - 1; i >= 0; i--) {
      const scan = this.#scans[i]!;
      const isOld = scan.speedKey !== this.#arrows?.key;
      // Without its message it only loses the arrows it has, which show another speed
      if (isOld && (scan.source || scan.speedKey != undefined)) {
        if (performance.now() >= until) {
          this.#speedsPending = true;
          return;
        }
        this.#writeSpeeds(scan, scan.source);
      }
    }
  }

  /** Whether scans still wait for their turn in `updateSpeeds` */
  public speedsPending(): boolean {
    return this.#speedsPending;
  }

  /** Takes the speeds of a scan it holds, whose message was read again */
  public readSpeeds(recordId: string, source: ScanSource): void {
    const scan = this.#records.get(recordId);
    if (scan && scan.speedKey !== this.#arrows?.key) {
      this.#writeSpeeds(scan, source);
    }
  }

  #writeSpeeds(scan: RingScan, source: ScanSource | undefined): void {
    const { page, start, count, order } = scan;
    const arrows = this.#arrows;
    const out = page.points
      .speedArrows()
      ?.speeds()
      .subarray(start, start + count);
    if (!arrows || !out) {
      return;
    }
    scan.speedFrames = this.#findFrames(scan, arrows.frames);
    const speeds = source && arrows.speedsOf(source, scan.speedFrames);
    if (speeds?.length === count) {
      for (let i = 0; i < count; i++) {
        out[i] = speeds[order ? order[i]! : i]!;
      }
    } else {
      out.fill(NaN); // also over what another scan left there
    }
    scan.speedKey = source && arrows.key;
    page.points.speedArrows()!.markSpeeds(start, count);
  }

  /** Whether it has a filter, also from the renderable that had it before a seek */
  public isFiltered(): boolean {
    return this.#filter != undefined;
  }

  /** Whether scans still wait for their turn in `updateFilter` */
  public filterPending(): boolean {
    return this.#filterPending;
  }

  /** Whether scans have older colors, speeds or an older filter, because their points are no longer known */
  public needsSources(): boolean {
    const coloring = this.#coloring;
    return this.#scans.some(
      (scan) =>
        !scan.source &&
        ((coloring?.needsSource === true && scan.colorKey !== coloring.key) ||
          scan.speedKey !== this.#arrows?.key ||
          (scan.filterKey !== this.#filter?.key && !this.#hasFilterFields(scan))),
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
      fitsShaderFrames(shader, this.#framesOf(scan)) &&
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
    const { page, start, count } = scan;
    const hadMask = scan.mask != undefined;
    const wasOnGpu = scan.isOnGpu === true;
    if (wasOnGpu) {
      scan.isOnGpu = false;
      scan.gpuMask = undefined;
      page.points.queueFilter(start, count, { showsAll: true });
    }
    scan.filterKey = filter?.key;
    scan.mask =
      known ??
      (filter &&
        storedFilterMask(
          filter,
          page.positionsOf(scan),
          scan.filterFields?.layout,
          this.#framesOf(scan),
          scan.order,
        ));
    if (hadMask || scan.mask) {
      page.writeSlots(scan);
      page.points.markSlots(start, count);
    }
    if (hadMask || scan.mask || wasOnGpu) {
      scan.object?.updateMask(scan.mask);
    }
  }

  /**
   * Copies a decoded scan into the ring, unless thinning skips it or the ring already has a scan
   * received at that time. Thins the history when the ring is out of slots, or out of space after
   * growing up to the point budget. A scan older than the newest (read back after a seek) is placed
   * in age order. A scan it already has only gets the colors, if the coloring changed since.
   */
  public push(
    { source, filtered, range, colorFrames, ...info }: RingScanInfo & PushedScan,
    positions: Float32Array,
    colors: Uint8Array,
    unpaintedColors?: Uint8Array,
    paintedPoints?: Uint8Array,
    /** To refresh the scans it has, without adding ones that it left out */
    { onlyHeld = false }: { onlyHeld?: boolean } = {},
  ): void {
    const count = positions.length / 3;
    // One point set can't address more; such a scan is only ever drawn as the latest
    if (count === 0 || count > MAX_SET_POINTS) {
      return;
    }
    // The same message pushed again (e.g. read back after a seek twice)
    const layerColors = unpaintedColors ?? colors;
    const held =
      info.recordId != undefined
        ? this.#records.get(info.recordId)
        : this.#find(info.receiveTime, info.messageTime, positions, layerColors);
    if (held) {
      if (held.colorKey !== this.#coloring?.key && held.count === count) {
        this.#setColors(held, { colors: layerColors, range });
        held.colorKey = this.#coloring?.key;
        held.colorFrames = this.#colorFramesIn(colorFrames);
      }
      return;
    }
    if (onlyHeld) {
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
    const { page, start } = this.#allocate(count, { mayThin: !thinned });
    const slot = this.#freeSlots.pop()!;
    this.#slotsUsed = Math.max(this.#slotsUsed, slot + 1);
    // A reused slot still has its last scan's row: hidden until this scan is placed
    this.#points.poses()!.fill(0, slot * POSE_FLOATS, (slot + 1) * POSE_FLOATS);
    this.#points.markPoses(slot, 1);
    const stored = page.positions.subarray(start * 3, (start + count) * 3);
    const order = createTileOrder(positions);
    copyPositions(positions, order, stored);
    // Scans read back after a seek can be older than the newest: keep the list in age order
    const at = firstIndex(this.#scans, (other) => other.receiveTime > info.receiveTime);
    const scan: RingScan = {
      ...info,
      page,
      slot,
      start,
      count,
      order,
      tiles: new Uint32Array(0),
      unpaintedColors: unpaintedColors && inOrder(unpaintedColors, order, 4),
      paintedPoints: paintedPoints && inOrder(paintedPoints, order, 1),
      colorKey: this.#coloring?.key,
      colorFrames: this.#colorFramesIn(colorFrames),
      words: PointWords.Color,
      posedAt: undefined,
      failedAt: undefined,
      stride: this.#stride,
      pushedAt: performance.now(),
    };
    this.#scans.splice(at, 0, scan);
    page.add(scan, createTileSpheres(stored));
    if (source) {
      this.#fieldNames = Object.keys(source.pointDetails(0) ?? {});
      this.#kept.keep(scan, source);
    }
    if (info.recordId != undefined) {
      this.#records.set(info.recordId, scan);
    }
    this.#livePoints += count;

    copyColors(colors, order, page.colorsOf(scan));
    this.#setWords(scan, range ? PointWords.Value : PointWords.Color, range);
    this.#writeSpeeds(scan, source);
    if (this.#readFilterFields(scan, source)) {
      if (this.#gpu?.filter === this.#filter && this.#fitsShader(scan, this.#gpu?.shader)) {
        this.#moveToGpu(scan, { isStored: false });
        page.points.markFields(start, count);
      } else {
        // The transforms may have changed since
        const isFixed = (this.#filter?.frames.length ?? 0) === 0;
        const known = isFixed && filtered?.key === this.#filter?.key ? filtered?.mask : undefined;
        this.#applyFilter(scan, known && order ? maskInOrder(known, order) : known);
      }
    }
    // What the GPU found for the points that were here before means nothing
    page.points.queueFilter(start, count, { showsAll: scan.isOnGpu !== true });
    page.points.markRange(start, count);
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
    this.#ensureRamp();
    for (const scan of this.#scans) {
      if (!paint && !scan.unpaintedColors) {
        continue;
      }
      const { count } = scan;
      this.#finishColors(scan);
      const colors = scan.page.colorsOf(scan);
      if (scan.unpaintedColors) {
        colors.set(scan.unpaintedColors);
      }
      if (paint) {
        scan.unpaintedColors ??= colors.slice();
        const paintedPoints = (scan.paintedPoints ??= new Uint8Array(count));
        paintedPoints.fill(0);
        paint(scan, scan.page.positionsOf(scan), colors, count, paintedPoints);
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
    this.#ensureRamp();
    for (const scan of this.#scans) {
      if (!hide && !scan.unpaintedColors) {
        continue;
      }
      this.#finishColors(scan);
      const colors = scan.page.colorsOf(scan);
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
      roomFor(this.#livePoints * 2 + reservePoints, maxPoints * 2) &&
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
    if (
      this.capacity() > MIN_SHRINK_CAPACITY &&
      this.#livePoints * SHRINK_BELOW < this.capacity()
    ) {
      this.#dropEmptyPages();
      for (const page of this.#pages) {
        if (page.livePoints * SHRINK_BELOW < page.capacity) {
          this.#resize(page, Math.ceil(page.livePoints * GROWTH));
        }
      }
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
      this.#updateFrames(scan);
      this.#placeSensor(scan);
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

    const hasHidden = scans.some(
      ({ mask, unpaintedColors }) => mask != undefined || unpaintedColors != undefined,
    );
    for (const page of this.#pages) {
      // Covers every live scan; points in free gaps are hidden by their slot
      page.points.drawCount = page.end();
      page.points.updateShapes();
      page.points.hasHidden = hasHidden;
    }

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
    return this.#pages.reduce((sum, { points }) => sum + points.drawCount, 0);
  }

  /** Buffer capacity in points */
  public capacity(): number {
    return this.#pages.reduce((sum, page) => sum + page.capacity, 0);
  }

  /**
   * Zoom to Data bounds in this object's space: live, resolved scans placed by their matrices, as
   * the GPU draws them (the raw buffers hold scan-local and expired points).
   */
  #computeBounds = (box: THREE.Box3): void => {
    const d = this.#points.poses()!;
    for (const scan of this.#scans) {
      const o = scan.slot * POSE_FLOATS;
      if (d[o] === 0 && d[o + 1] === 0 && d[o + 2] === 0) {
        continue; // hidden: no transform (a rotation row is never zero)
      }
      readPoseRows(tempMatrix, d.subarray(o, o + POSE_FLOATS));
      const mask = this.#maskOf(scan);
      const positions = scan.page.positionsOf(scan);
      for (let i = 0; i < positions.length; i += 3) {
        if (!isPointVisible(mask, i / 3)) {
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
   * A free range of `count` points: in a page that has one, the newest scan's first, else in grown
   * buffers, else (at the budget) after packing the live scans of a page, thinning or dropping
   * first only as far as needed (see below).
   */
  #allocate(count: number, { mayThin }: { mayThin: boolean }): { page: PointPage; start: number } {
    const newest = this.#scans.at(-1);
    const pages = newest
      ? [newest.page, ...this.#pages.filter((page) => page !== newest.page)]
      : this.#pages;
    for (const page of pages) {
      const next = page === newest?.page ? newest.start + newest.count : 0;
      const start = page.findRoom(count, next);
      if (start != undefined) {
        return { page, start };
      }
    }
    // A single scan bigger than the budget still fits; the budget only limits accumulation
    const maxCapacity = Math.max(this.#maxPoints, count);
    const grown = this.#grow(count, maxCapacity - this.capacity());
    if (grown) {
      return { page: grown, start: grown.livePoints };
    }
    // At the budget with no free range that fits: pack the live scans so the free space is one
    // range. Packing re-uploads every point, so first thin (once: each thinning halves the intake):
    // - if the scan won't fit even packed, as #makeRoom decides (thin, or drop the least)
    // - if it would, only when thinning brings the history under 3/4 of the buffers, so the next
    //   pack is far off; nothing is dropped for that
    // Whatever still doesn't fit is dropped below.
    const capacity = Math.min(this.capacity(), maxCapacity);
    if (mayThin && this.#scans.length > 1) {
      const over = this.#livePoints + count - capacity;
      const early = this.#livePoints + count - Math.floor((capacity * 3) / 4);
      if (over > 0) {
        this.#makeRoom(over);
      } else if (early > 0 && this.#thinnedPoints() >= early) {
        this.#thin();
      }
    }
    while (this.#scans.length > 0 && this.#livePoints + count > capacity) {
      this.#makeRoom(this.#livePoints + count - capacity, { thin: false });
    }
    let emptiest = this.#pages[0]!;
    for (const page of this.#pages) {
      if (page.capacity - page.livePoints > emptiest.capacity - emptiest.livePoints) {
        emptiest = page;
      }
    }
    if (emptiest.capacity - emptiest.livePoints >= count) {
      this.#resize(emptiest, emptiest.capacity);
      return { page: emptiest, start: emptiest.livePoints };
    }
    // The pages have the room only together: one of its own for this scan, instead of an empty one
    this.#dropEmptyPages();
    const [first] = this.#pages;
    const page = first!.livePoints === 0 ? first! : this.#addPage();
    this.#resize(page, count);
    return { page, start: 0 };
  }

  /** The last page or a new one with room for `count` points, if `room` more points allow it */
  #grow(count: number, room: number): PointPage | undefined {
    const last = this.#pages.at(-1)!;
    const wanted = Math.min(
      Math.max(this.#pagePoints, count),
      last.capacity + room,
      Math.max(Math.ceil(last.capacity * GROWTH), last.livePoints + count * 2),
    );
    if (wanted > last.capacity && last.livePoints + count <= wanted) {
      this.#resize(last, wanted);
      return last;
    }
    if (last.livePoints === 0 || room < count) {
      return undefined;
    }
    const page = this.#addPage();
    // The history is long already, so the page starts with room for more than a few scans
    this.#resize(page, Math.min(room, Math.max(count, Math.ceil(this.#pagePoints / 4))));
    return page;
  }

  #addPage(): PointPage {
    const points = new RasterPoints(`${this.#points.name}:${this.#pages.length}`, {
      posesOf: this.#points,
    });
    points.layers.mask = this.#points.layers.mask;
    applyStyle(points, this.#style);
    this.add(points);
    const page = new PointPage(points, this.#hiddenSlot);
    page.frames = this.#frameRows;
    page.setArrows(this.#origins);
    this.#styleArrows(page);
    this.#pages.push(page);
    return page;
  }

  #dropEmptyPages(): void {
    this.#pages = this.#pages.filter((page, index) => {
      if (index === 0 || page.livePoints > 0) {
        return true;
      }
      page.points.removeFromParent();
      page.dispose();
      return false;
    });
  }

  /** Reallocates a page at `capacity` points with its scans packed in age order */
  #resize(page: PointPage, capacity: number): void {
    this.#next = undefined;
    page.resize(
      capacity,
      this.#scans.filter((scan) => scan.page === page),
      this.#gpu?.shader,
    );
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
    const freed = new Set<RingScan>();
    this.#scans = this.#scans.filter((scan, i) => {
      if (isKept(scan, i)) {
        return true;
      }
      this.#free(scan, { keepsList: true });
      freed.add(scan);
      return false;
    });
    if (freed.size > 0) {
      for (const page of this.#pages) {
        page.dropFromList(freed);
      }
    }
  }

  /** Remembers the newest scan dropped for the budget (drops aren't always in age order) */
  #noteBudgetDrop(scan: RingScan): void {
    if (this.#budgetEvictedUntil == undefined || scan.receiveTime > this.#budgetEvictedUntil) {
      this.#budgetEvictedUntil = scan.receiveTime;
    }
  }

  #free(scan: RingScan, options?: { keepsList: boolean }): void {
    if (scan.recordId != undefined) {
      this.#records.delete(scan.recordId);
    }
    this.#kept.release(scan);
    scan.object?.dispose();
    scan.object = undefined;
    this.#livePoints -= scan.count;
    this.#range = undefined;
    scan.page.remove(scan, options);
    this.#freeSlots.push(scan.slot);
  }
}
