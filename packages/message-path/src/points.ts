// SPDX-License-Identifier: MPL-2.0

// The points of a point cloud, read from its packed bytes. A path sees them as the array `points`,
// e.g. `/lidar.points[:]{intensity>10}.z`, without unpacking them: a filter becomes one bit per
// point, computed a column at a time.

import { conditionTruth, evaluateExpression } from "./expression"; // eslint-disable-line import/no-cycle
import {
  comparedValue,
  comparisonsTruth,
  compareValues,
  filterComparisons,
  isBareField,
  nullTruth,
  onlyModifiers,
} from "./filterMatches";
import type { FrameTarget } from "./frames";
import { SEVERAL_VALUES } from "./functions";
import {
  applyFunction,
  applyModifier,
  fieldsFunction,
  isArrayReducer,
  FLOAT64_STRUCTURE,
  modifierFrame,
  modifierResultStructure,
  modifierTarget,
  numberFunction,
} from "./modifiers";
import { expressionNodes, expressionPaths, isCondition, isTest } from "./parseMessagePath";
import type {
  MessagePathExpression,
  MessagePathFilter,
  MessagePathModifier,
  MessagePathPart,
  OperatorType,
} from "./types";
import { toNumber } from "./values";

/** Index range `[first, last]` of a slice from `start` to `end` (inclusive, negative from the end). */
export function sliceIndexRange(
  start: number,
  end: number,
  length: number,
): { first: number; last: number } {
  const first = Math.max(0, start < 0 ? length + start : start);
  const last = Math.min(length - 1, end < 0 ? length + end : end);
  return { first, last };
}

/** The array of points in a point cloud message, next to the message's own fields */
export const POINTS = "points";

/** The fields of a message its points are read from, whatever its encoding */
export const POINT_CLOUD_FIELDS: readonly string[] = [
  "fields",
  "data",
  "compressed_data",
  "format",
  "point_step",
  "point_stride",
  "row_step",
  "width",
  "height",
  "is_bigendian",
];

export type PointNumberType =
  | "int8"
  | "uint8"
  | "int16"
  | "uint16"
  | "int32"
  | "uint32"
  | "float16"
  | "float32"
  | "float64";

export type PointColumn = {
  readonly offset: number;
  readonly type: PointNumberType;
  /** Calculated from the position instead: `row` (3 factors, then what is added) for x, y and z */
  readonly placed?: { axes: readonly (PointColumn | undefined)[]; row: readonly number[] };
};

/**
 * How to get from the points of a cloud to a frame, for each frame: the first 3 rows of a matrix,
 * one after another
 */
export type PointFrames = ReadonlyMap<string, ArrayLike<number>>;

/** Where the points of a cloud are in its bytes */
export type PointLayout = {
  readonly view: DataView;
  readonly count: number;
  /** Bytes from one point to the next in a row */
  readonly step: number;
  /** Points per row, and bytes from one row to the next. Rows can end in padding. */
  readonly width: number;
  readonly rowStep: number;
  readonly littleEndian: boolean;
  readonly columns: ReadonlyMap<string, PointColumn>;
};

/** One bit per point, the lowest of each word first */
export type PointMask = Uint32Array;

const SIZES: Record<PointNumberType, number> = {
  int8: 1,
  uint8: 1,
  int16: 2,
  uint16: 2,
  int32: 4,
  uint32: 4,
  float16: 2,
  float32: 4,
  float64: 8,
};

// `datatype` in sensor_msgs/PointField, from 1
const ROS_TYPES: readonly (PointNumberType | undefined)[] = [
  undefined,
  "int8",
  "uint8",
  "int16",
  "uint16",
  "int32",
  "uint32",
  "float32",
  "float64",
];
// `type` in foxglove.PackedElementField
const FOXGLOVE_TYPES: readonly (PointNumberType | undefined)[] = [
  undefined,
  "uint8",
  "int8",
  "uint16",
  "int16",
  "uint32",
  "int32",
  "float32",
  "float64",
  "float16",
];

type CloudField = {
  name?: unknown;
  offset?: unknown;
  datatype?: unknown;
  type?: unknown;
  count?: unknown;
};
type CloudMessage = {
  fields?: unknown;
  data?: unknown;
  point_step?: unknown;
  point_stride?: unknown;
  row_step?: unknown;
  width?: unknown;
  height?: unknown;
  is_bigendian?: unknown;
};

function columnOf(field: CloudField, step: number): PointColumn | undefined {
  const { offset, datatype, type, count = 1 } = field;
  const numberType = ROS_TYPES[Number(datatype)] ?? FOXGLOVE_TYPES[Number(type)];
  // Several numbers in one field are not supported, as in the 3D panel
  if (numberType == undefined || typeof offset !== "number" || count !== 1) {
    return undefined;
  }
  return offset >= 0 && offset + SIZES[numberType] <= step
    ? { offset, type: numberType }
    : undefined;
}

/** The layout of a sensor_msgs/PointCloud2 or foxglove.PointCloud, or undefined for anything else */
export function pointLayout(message: unknown): PointLayout | undefined {
  if (typeof message !== "object" || message == undefined) {
    return undefined;
  }
  const { fields, data, point_step, point_stride, row_step, width, height, is_bigendian } =
    message as CloudMessage;
  const step = point_step ?? point_stride;
  if (
    !Array.isArray(fields) ||
    !(data instanceof Uint8Array) ||
    typeof step !== "number" ||
    !(step > 0)
  ) {
    return undefined;
  }
  const columns = new Map<string, PointColumn>();
  for (const field of fields as CloudField[]) {
    const column = columnOf(field, step);
    if (column && typeof field.name === "string") {
      columns.set(field.name, column);
    }
  }
  const bytes = data.byteLength;
  const view = new DataView(data.buffer, data.byteOffset, bytes);
  const littleEndian = is_bigendian !== true;
  const fitting = Math.floor(bytes / step);
  if (typeof width !== "number" || typeof height !== "number") {
    const row = { width: fitting, rowStep: bytes };
    return { view, count: fitting, step, ...row, littleEndian, columns };
  }
  const packedRow = width * step;
  const rowStep = typeof row_step === "number" && row_step > packedRow ? row_step : packedRow;
  // A message cut short has fewer points than it says
  const rows = rowStep > 0 ? Math.min(height, Math.floor(bytes / rowStep)) : 0;
  const rest = rows < height ? Math.floor((bytes - rows * rowStep) / step) : 0;
  const count = rows * width + Math.min(rest, width);
  return { view, count, step, width, rowStep, littleEndian, columns };
}

const BLOCK = 2048;
const isLittleEndianMachine = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const hasFloat16 = typeof (DataView.prototype as Partial<DataView>).getFloat16 === "function";

/** Decodes IEEE 754 half-precision bits, for browsers without DataView.getFloat16. */
function halfToFloat(bits: number): number {
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  if (exponent === 0) {
    return sign * fraction * 2 ** -24;
  }
  if (exponent === 0x1f) {
    return fraction === 0 ? sign * Infinity : NaN;
  }
  return sign * (1024 + fraction) * 2 ** (exponent - 25);
}

/** `count` numbers from byte `at`, each `step` bytes after the last. One loop per type: fast. */
function readRun(
  { view, step, littleEndian }: PointLayout,
  type: PointNumberType,
  at: number,
  out: Float64Array,
  from: number,
  count: number,
): void {
  const to = from + count;
  let p = at;
  switch (type) {
    case "int8":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getInt8(p);
      }
      return;
    case "uint8":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getUint8(p);
      }
      return;
    case "int16":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getInt16(p, littleEndian);
      }
      return;
    case "uint16":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getUint16(p, littleEndian);
      }
      return;
    case "int32":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getInt32(p, littleEndian);
      }
      return;
    case "uint32":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getUint32(p, littleEndian);
      }
      return;
    case "float16":
      for (let i = from; i < to; i++, p += step) {
        out[i] = hasFloat16
          ? view.getFloat16(p, littleEndian)
          : halfToFloat(view.getUint16(p, littleEndian));
      }
      return;
    case "float32":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getFloat32(p, littleEndian);
      }
      return;
    case "float64":
      for (let i = from; i < to; i++, p += step) {
        out[i] = view.getFloat64(p, littleEndian);
      }
      return;
  }
}

/** The numbers of `column` for `count` points from `first`, to the start of `out` */
function readColumn(
  layout: PointLayout,
  { offset, type, placed }: PointColumn,
  first: number,
  count: number,
  out: Float64Array,
): void {
  if (placed) {
    readPlaced(layout, placed, first, count, out);
    return;
  }
  const { width, rowStep, step } = layout;
  if (rowStep === width * step || count === 0) {
    readRun(layout, type, first * step + offset, out, 0, count);
    return;
  }
  let done = 0;
  while (done < count) {
    const point = first + done;
    const column = point % width;
    const run = Math.min(count - done, width - column);
    const at = Math.floor(point / width) * rowStep + column * step + offset;
    readRun(layout, type, at, out, done, run);
    done += run;
  }
}

const placedAxis = new Float64Array(BLOCK);

/** One coordinate of the points in another frame */
function readPlaced(
  layout: PointLayout,
  { axes, row }: NonNullable<PointColumn["placed"]>,
  first: number,
  count: number,
  out: Float64Array,
): void {
  out.fill(row[3]!, 0, count);
  for (let done = 0; done < count; done += BLOCK) {
    const run = Math.min(BLOCK, count - done);
    for (const [n, axis] of axes.entries()) {
      const factor = row[n]!;
      if (axis) {
        readColumn(layout, axis, first + done, run, placedAxis);
        for (let i = 0; i < run; i++) {
          out[done + i]! += factor * placedAxis[i]!;
        }
      }
    }
  }
}

/** The points with their position in another frame, and nothing else */
function layoutInFrame(layout: PointLayout, rows: ArrayLike<number>): PointLayout {
  const axes = ["x", "y", "z"].map((name) => layout.columns.get(name));
  const columns = new Map(
    ["x", "y", "z"].map((name, n): [string, PointColumn] => {
      const row = Array.from({ length: 4 }, (_, i) => rows[n * 4 + i]!);
      return [name, { offset: 0, type: "float64", placed: { axes, row } }];
    }),
  );
  return { ...layout, columns };
}

/**
 * The frame that a comparison like `{@in("map").z<3}` compares in, and the comparison `{z<3}` to do
 * there. Undefined for one in the cloud's own frame.
 */
export function comparisonInFrame(
  comparison: MessagePathFilter,
): { frame: string; target?: FrameTarget; comparison: MessagePathFilter } | undefined {
  const [first, ...rest] = comparison.modifiers ?? [];
  const frame =
    first?.type === "modifier" && comparison.path.length === 0 ? modifierFrame(first) : undefined;
  if (frame == undefined) {
    return undefined;
  }
  const end = rest.findIndex((step) => step.type === "modifier");
  const fields = end < 0 ? rest : rest.slice(0, end);
  const modifiers = rest.slice(fields.length);
  return {
    frame,
    target: first?.type === "modifier" ? modifierTarget(first) : undefined,
    comparison: {
      ...comparison,
      path: fields.map(({ name }) => name),
      modifiers: modifiers.length > 0 ? modifiers : undefined,
    },
  };
}

/** From `frames`, or else for the message that a path is evaluated for */
function rowsToFrame(
  { frame, target }: { frame: string; target?: FrameTarget },
  frames: PointFrames | undefined,
): ArrayLike<number> | undefined {
  return frames ? frames.get(frame) : target?.ofPoints()?.rows;
}

/** The frames that `filters` compare in, besides the cloud's own */
export function filterFrames(filters: readonly MessagePathFilter[]): string[] {
  const frames = filters
    .flatMap(pointComparisons)
    .map((comparison) => comparisonInFrame(comparison)?.frame);
  return [...new Set(frames)].filter((frame) => frame != undefined);
}

/** Only the fields `names` of a cloud, copied out of its bytes. Other fields stay unknown. */
export function packPointFields(layout: PointLayout, names: readonly string[]): PointLayout {
  const { count } = layout;
  const fields = names.flatMap((name) => {
    const column = layout.columns.get(name);
    // 32-bit integers can need a double; the others fit a float exactly
    const isDouble =
      column?.type === "float64" || column?.type === "int32" || column?.type === "uint32";
    return column ? [{ name, column, isDouble }] : [];
  });
  const size = fields.some(({ isDouble }) => isDouble) ? 8 : 4;
  const step = fields.length * size;
  const data = new (size === 8 ? Float64Array : Float32Array)(count * fields.length);
  const block = new Float64Array(BLOCK);
  fields.forEach(({ column }, field) => {
    for (let first = 0; first < count; first += BLOCK) {
      const run = Math.min(BLOCK, count - first);
      readColumn(layout, column, first, run, block);
      for (let i = 0, at = first * fields.length + field; i < run; i++, at += fields.length) {
        data[at] = block[i]!;
      }
    }
  });
  const type = size === 8 ? "float64" : "float32";
  return {
    view: new DataView(data.buffer),
    count,
    step,
    width: count,
    rowStep: count * step,
    littleEndian: isLittleEndianMachine,
    columns: new Map(fields.map(({ name }, i) => [name, { offset: i * size, type }])),
  };
}

/** How a number is kept in the 32 bits of a word */
export type PointWordType = "f32" | "i32" | "u32";

/** The type a word keeps every number of `type` in without loss, undefined if there is none */
export function pointWordType(type: PointNumberType): PointWordType | undefined {
  return type === "float64"
    ? undefined
    : type === "int32"
      ? "i32"
      : type === "uint32"
        ? "u32"
        : "f32";
}

/** Whether the bytes of a cloud are already what `writePointWords` writes */
function hasSameWords(
  { view, step, width, rowStep, littleEndian, columns }: PointLayout,
  fields: readonly { name: string; type: PointWordType }[],
): boolean {
  return (
    isLittleEndianMachine &&
    littleEndian &&
    view.byteOffset % 4 === 0 &&
    step === fields.length * 4 &&
    rowStep === width * step &&
    fields.every(({ name, type }, i) => {
      const column = columns.get(name);
      return type === "f32" && column?.type === "float32" && column.offset === i * 4;
    })
  );
}

/**
 * Writes the numbers of `fields` for all points to `out`, for a GPU: a word per field, all fields of
 * a point next to each other. Returns whether the cloud has all the fields.
 */
export function writePointWords(
  layout: PointLayout,
  fields: readonly { name: string; type: PointWordType }[],
  out: Uint32Array,
): boolean {
  if (hasSameWords(layout, fields)) {
    const { view, count } = layout;
    out.set(new Uint32Array(view.buffer, view.byteOffset, count * fields.length));
    return true;
  }
  const { buffer, byteOffset, length } = out;
  const views = {
    f32: new Float32Array(buffer, byteOffset, length),
    i32: new Int32Array(buffer, byteOffset, length),
    u32: out,
  };
  const block = new Float64Array(BLOCK);
  for (const [field, { name, type }] of fields.entries()) {
    const column = layout.columns.get(name);
    if (!column) {
      return false;
    }
    const words = views[type];
    for (let first = 0; first < layout.count; first += BLOCK) {
      const run = Math.min(BLOCK, layout.count - first);
      readColumn(layout, column, first, run, block);
      for (let i = 0, at = first * fields.length + field; i < run; i++, at += fields.length) {
        words[at] = block[i]!;
      }
    }
  }
  return true;
}

/** The number at `index` of `column` */
function readNumber(layout: PointLayout, column: PointColumn, index: number): number {
  const out = new Float64Array(1);
  readColumn(layout, column, index, 1, out);
  return out[0]!;
}

/** Point `index` as an object with the cloud's fields */
export function pointAt(layout: PointLayout, index: number): Record<string, number> {
  const point: Record<string, number> = {};
  for (const [name, column] of layout.columns) {
    point[name] = readNumber(layout, column, index);
  }
  return point;
}

export function newPointMask(count: number): PointMask {
  return new Uint32Array(Math.ceil(count / 32));
}

export function countPoints(mask: PointMask): number {
  let total = 0;
  for (let word of mask) {
    word -= (word >>> 1) & 0x55555555;
    word = (word & 0x33333333) + ((word >>> 2) & 0x33333333);
    total += Math.imul((word + (word >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
  }
  return total;
}

function forEachPoint(mask: PointMask, fn: (index: number) => void): void {
  for (let w = 0; w < mask.length; w++) {
    let word = mask[w]!;
    while (word !== 0) {
      const bit = 31 - Math.clz32(word & -word);
      fn(w * 32 + bit);
      word &= word - 1;
    }
  }
}

/** The indexes of the points in `mask`, in order */
export function pointIndexes(mask: PointMask): Uint32Array {
  const indexes = new Uint32Array(countPoints(mask));
  let n = 0;
  forEachPoint(mask, (index) => {
    indexes[n++] = index;
  });
  return indexes;
}

/** Clears the bits after the last point */
function trimMask(mask: PointMask, count: number): PointMask {
  const rest = count % 32;
  if (rest !== 0) {
    mask[mask.length - 1]! &= (1 << rest) - 1;
  }
  return mask;
}

const float = new Float64Array(1);
const floatBits = new BigInt64Array(float.buffer);

/** The next double after `x` towards +Infinity */
function nextUp(x: number): number {
  if (x === 0) {
    return Number.MIN_VALUE;
  }
  if (!(x < Infinity)) {
    return NaN; // nothing is above
  }
  float[0] = x;
  floatBits[0]! += x > 0 ? 1n : -1n;
  return float[0];
}

export type FilterRange = { lo: number; hi: number; isInverted: boolean };

/** The numbers `x` for which `x operator value` holds; NaN bounds hold none */
export function filterRange({ operator, value }: MessagePathFilter): FilterRange | undefined {
  if (typeof value !== "number" && typeof value !== "bigint") {
    return undefined;
  }
  const bound = Number(value);
  if (typeof value === "bigint" && (!Number.isFinite(bound) || BigInt(bound) !== value)) {
    return undefined; // too big to be a double
  }
  switch (operator) {
    case "==":
      return { lo: bound, hi: bound, isInverted: false };
    case "!=":
      return { lo: bound, hi: bound, isInverted: true };
    case ">=":
      return { lo: bound, hi: Infinity, isInverted: false };
    case "<=":
      return { lo: -Infinity, hi: bound, isInverted: false };
    case ">":
      return { lo: nextUp(bound), hi: Infinity, isInverted: false };
    case "<":
      return { lo: -Infinity, hi: -nextUp(-bound), isInverted: false };
    case undefined:
      return undefined;
  }
}

// The loops below have no branch per point: how many points match does not change their speed

/** Sets the bits of `count` numbers in `values` that are in the range, from point `first` on */
function maskValues(
  values: Float64Array,
  first: number,
  count: number,
  lo: number,
  hi: number,
  mask: PointMask,
): void {
  for (let i = 0; i < count; i += 32) {
    const end = Math.min(32, count - i);
    let word = 0;
    for (let bit = 0; bit < end; bit++) {
      const v = values[i + bit]!;
      word |= (Number(v >= lo) & Number(v <= hi)) << bit;
    }
    mask[(first + i) >>> 5] = word;
  }
}

/** Like `maskValues`, straight from 32-bit floats that start at an even multiple of 4 bytes */
function maskAlignedFloats(
  floats: Float32Array,
  start: number,
  step: number,
  count: number,
  lo: number,
  hi: number,
  mask: PointMask,
): void {
  let p = start;
  for (let i = 0; i < count; i += 32) {
    const end = Math.min(32, count - i);
    let word = 0;
    for (let bit = 0; bit < end; bit++, p += step) {
      const v = floats[p]!;
      word |= (Number(v >= lo) & Number(v <= hi)) << bit;
    }
    mask[i >>> 5] = word;
  }
}

/** `floats[start + i * step]` are the numbers of `column` for each point, if they can be read so */
function alignedFloats(
  { view, step, width, rowStep, littleEndian }: PointLayout,
  { offset, type, placed }: PointColumn,
): { floats: Float32Array; start: number; step: number } | undefined {
  const { byteOffset, byteLength, buffer } = view;
  const isAligned = byteOffset % 4 === 0 && offset % 4 === 0 && step % 4 === 0;
  return isLittleEndianMachine &&
    littleEndian &&
    !placed &&
    type === "float32" &&
    isAligned &&
    rowStep === width * step
    ? {
        floats: new Float32Array(buffer, byteOffset, byteLength >>> 2),
        start: offset / 4,
        step: step / 4,
      }
    : undefined;
}

/** The points whose distance from the origin is in the range, for the most common layout */
function distanceMask(
  layout: PointLayout,
  { lo, hi, isInverted }: FilterRange,
): PointMask | undefined {
  const { x, y, z } = Object.fromEntries(layout.columns);
  const [xs, ys, zs] = [x, y, z].map((column) => column && alignedFloats(layout, column));
  if (!xs || !ys || !zs) {
    return undefined;
  }
  const { count } = layout;
  const { floats, step } = xs;
  const [xAt, yAt, zAt] = [xs.start, ys.start, zs.start];
  const mask = newPointMask(count);
  let p = 0;
  for (let i = 0; i < count; i += 32) {
    const end = Math.min(32, count - i);
    let word = 0;
    for (let bit = 0; bit < end; bit++, p += step) {
      const vx = floats[p + xAt]!;
      const vy = floats[p + yAt]!;
      const vz = floats[p + zAt]!;
      const v = Math.sqrt(vx * vx + vy * vy + vz * vz);
      word |= (Number(v >= lo) & Number(v <= hi)) << bit;
    }
    mask[i >>> 5] = word;
  }
  return isInverted ? invertMask(mask, count) : mask;
}

function maskFloats(
  { view, step, count }: PointLayout,
  offset: number,
  lo: number,
  hi: number,
  mask: PointMask,
): void {
  let p = offset;
  for (let i = 0; i < count; i += 32) {
    const end = Math.min(32, count - i);
    let word = 0;
    for (let bit = 0; bit < end; bit++, p += step) {
      const v = view.getFloat32(p, true);
      word |= (Number(v >= lo) & Number(v <= hi)) << bit;
    }
    mask[i >>> 5] = word;
  }
}

function invertMask(mask: PointMask, count: number): PointMask {
  for (let i = 0; i < mask.length; i++) {
    mask[i] = ~mask[i]!;
  }
  return trimMask(mask, count);
}

/** The points whose number in `column` is in the range */
function columnMask(
  layout: PointLayout,
  column: PointColumn,
  { lo, hi, isInverted }: FilterRange,
): PointMask {
  const { offset, type } = column;
  const { count, step, width, rowStep, littleEndian } = layout;
  const mask = newPointMask(count);
  const aligned = alignedFloats(layout, column);
  if (aligned) {
    maskAlignedFloats(aligned.floats, aligned.start, aligned.step, count, lo, hi, mask);
  } else if (type === "float32" && littleEndian && rowStep === width * step) {
    maskFloats(layout, offset, lo, hi, mask);
  } else {
    const block = new Float64Array(BLOCK);
    for (let first = 0; first < count; first += BLOCK) {
      const size = Math.min(BLOCK, count - first);
      readColumn(layout, column, first, size, block);
      maskValues(block, first, size, lo, hi, mask);
    }
  }
  return isInverted ? invertMask(mask, count) : mask;
}

/** Fills the start of `out` with a number per point, from point `first` on */
type FillBlock = (first: number, count: number, out: Float64Array) => void;

const isNorm = ({ name }: MessagePathModifier) => name === "norm" || name === "magnitude";

/** What a function over several fields gives for each point, such as `@max(x, y)` */
function combinedNumbers(
  layout: PointLayout,
  modifier: MessagePathModifier,
): FillBlock | undefined {
  const combine = fieldsFunction(modifier);
  const inputs = modifier.args.map((arg) =>
    Array.isArray(arg) && arg.length === 1
      ? layout.columns.get(arg[0] as string)
      : typeof arg === "number"
        ? arg
        : undefined,
  );
  if (!combine || inputs.includes(undefined)) {
    return undefined;
  }
  const blocks = inputs.map((input) =>
    new Float64Array(BLOCK).fill(typeof input === "number" ? input : 0),
  );
  const values = new Float64Array(inputs.length);
  return (first, count, out) => {
    for (const [n, input] of inputs.entries()) {
      if (typeof input === "object") {
        readColumn(layout, input, first, count, blocks[n]!);
      }
    }
    for (let i = 0; i < count; i++) {
      for (let n = 0; n < values.length; n++) {
        values[n] = blocks[n]![i]!;
      }
      out[i] = combine(values) ?? NaN;
    }
  };
}

/** The numbers a comparison of a point reads, or undefined if they are not simply numbers */
function comparedNumbers(
  layout: PointLayout,
  path: readonly string[],
  steps: NonNullable<MessagePathFilter["modifiers"]>,
): FillBlock | undefined {
  const modifiers = onlyModifiers(steps);
  if (!modifiers) {
    return undefined;
  }
  let functions = modifiers;
  let fill: FillBlock;
  const column = path.length === 1 ? layout.columns.get(path[0]!) : undefined;
  if (column) {
    fill = (first, count, out) => {
      readColumn(layout, column, first, count, out);
    };
  } else {
    const [norm, ...rest] = modifiers;
    const combined = path.length === 0 && norm ? combinedNumbers(layout, norm) : undefined;
    const { x, y, z } = Object.fromEntries(layout.columns);
    functions = rest;
    if (combined) {
      fill = combined;
    } else if (path.length > 0 || !norm || !isNorm(norm) || norm.args.length > 0 || !x || !y) {
      return undefined;
    } else {
      // The distance from the sensor
      const axes = z ? [x, y, z] : [x, y];
      const axis = new Float64Array(BLOCK);
      fill = (first, count, out) => {
        out.fill(0, 0, count);
        for (const each of axes) {
          readColumn(layout, each, first, count, axis);
          for (let i = 0; i < count; i++) {
            out[i]! += axis[i]! * axis[i]!;
          }
        }
        for (let i = 0; i < count; i++) {
          out[i] = Math.sqrt(out[i]!);
        }
      };
    }
  }
  const applied: ((x: number) => number)[] = [];
  for (const [i, modifier] of functions.entries()) {
    if (isArrayReducer(modifier)) {
      // `t.@min` is that of all points
      return constantOf(
        filledNumbers(withFunctions(fill, applied), 0, layout.count),
        functions.slice(i),
      );
    }
    const fn = numberFunction(modifier);
    if (!fn) {
      return undefined;
    }
    applied.push(fn);
  }
  return withFunctions(fill, applied);
}

function withFunctions(fill: FillBlock, functions: readonly ((x: number) => number)[]): FillBlock {
  return functions.length === 0
    ? fill
    : (first, count, out) => {
        fill(first, count, out);
        for (const fn of functions) {
          for (let i = 0; i < count; i++) {
            out[i] = fn(out[i]!);
          }
        }
      };
}

/**
 * The numbers that `filter` compares, or those its expression gives, for `count` points from `first` on. NaN where there is none,
 * also in a frame that is not in `frames`. Variables must be filled in.
 */
export function pointNumbers(
  cloud: PointLayout,
  filter: MessagePathFilter,
  {
    first = 0,
    count = cloud.count - first,
    frames,
  }: { first?: number; count?: number; frames?: PointFrames } = {},
): Float64Array {
  const fill = filter.expression
    ? expressionNumbers(cloud, filter.expression, frames)
    : (comparisonNumbers(cloud, filter, frames) ?? NO_NUMBER);
  return filledNumbers(fill, first, count);
}

// Expressions over points, like `t - (t).@min < 5`. A path without a topic gives a number for each
// point, or the numbers of all points if the whole is reduced to one, as in a path over `points[:]`.

/** Whether a function makes one number of many, like `.@min` but not `.@min(3)` */
export function isReducer(modifier: MessagePathModifier): boolean {
  const result = modifierResultStructure(modifier, {
    structureType: "array",
    next: FLOAT64_STRUCTURE,
    datatype: "",
  });
  return result != undefined && result.structureType !== "array";
}

/** Whether `step` makes one number of an array or of several fields */
export function isReducingStep(step: MessagePathPart): boolean {
  return step.type === "modifier" && isReducer(step);
}

/** What a path in an expression reads of each point, and of which points if not of all */
export type PointPath = {
  comparison: MessagePathFilter;
  part?: { start: number; end: number; filters: readonly MessagePathFilter[] };
};

/** Undefined for a path that gives no numbers of points */
export function pointPath({
  topicName,
  messagePath,
}: Extract<MessagePathExpression, { kind: "path" }>): PointPath | undefined {
  if (topicName !== "") {
    return undefined;
  }
  let rest = messagePath;
  let part: PointPath["part"];
  const [first, slice] = messagePath;
  if (first?.type === "name" && first.name === POINTS && slice?.type === "slice") {
    const { start, end } = slice;
    const after = messagePath.slice(2);
    const count = after.findIndex((each) => each.type !== "filter");
    const filters = after.filter((each, i) => each.type === "filter" && i < count);
    rest = after.slice(count);
    if (count < 0 || typeof start === "object" || typeof end === "object") {
      return undefined;
    }
    if (start !== 0 || end !== Infinity || filters.length > 0) {
      part = { start, end, filters: filters as MessagePathFilter[] };
    }
  }
  const steps = rest.filter((each) => each.type === "name" || each.type === "modifier");
  if (steps.length === 0 || steps.length < rest.length) {
    return undefined;
  }
  const names = steps.findIndex((each) => each.type === "modifier");
  const fields = names < 0 ? steps : steps.slice(0, names);
  const modifiers = steps.slice(fields.length);
  const comparison: MessagePathFilter = {
    type: "filter",
    path: fields.map(({ name }) => name),
    ...(modifiers.length > 0 && { modifiers }),
    nameLoc: 0,
    valueLoc: 0,
    repr: "",
  };
  return { comparison, part };
}

/** What `filter` reads of the points, as comparisons: its own, or one for each path it has */
export function pointComparisons(filter: MessagePathFilter): MessagePathFilter[] {
  return filter.expression
    ? [...expressionPaths(filter.expression)].flatMap((path) => {
        const read = pointPath(path);
        return read
          ? [...(read.part?.filters ?? []).flatMap(pointComparisons), read.comparison]
          : [];
      })
    : filterComparisons(filter);
}

/** Whether `filter` reads certain points, like `points[0].t`, so their order matters */
export function readsPointsByIndex(filter: MessagePathFilter): boolean {
  return (
    filter.expression != undefined &&
    [...expressionPaths(filter.expression)].some((path) => {
      const { part } = pointPath(path) ?? {};
      return (
        part != undefined &&
        (part.start !== 0 || part.end !== Infinity || part.filters.some(readsPointsByIndex))
      );
    })
  );
}

/** `hypot(x, y)` of fields as the path `.norm(x, y)`, which is fast to compute */
export function callAsPath(
  node: MessagePathExpression,
): Extract<MessagePathExpression, { kind: "path" }> | undefined {
  if (node.kind !== "call" || node.name !== "hypot" || node.args.length > 3) {
    return undefined;
  }
  const fields = node.args.flatMap((arg) => {
    const [field, ...rest] =
      arg.kind === "path" && arg.topicName === "" ? arg.messagePath : [undefined];
    return field?.type === "name" && rest.length === 0 ? [[field.name]] : [];
  });
  return fields.length === node.args.length && fields.length > 1
    ? {
        kind: "path",
        topicName: "",
        topicNameRepr: "",
        messagePath: [
          {
            type: "modifier",
            name: "norm",
            isCall: true,
            args: fields,
            repr: `norm(${fields.join(", ")})`,
          },
        ],
      }
    : undefined;
}

/** `node` without parentheses that do nothing, and with their functions added to a single path */
function withoutGroup(node: MessagePathExpression): MessagePathExpression {
  if (node.kind === "call") {
    return callAsPath(node) ?? node;
  }
  if (node.kind !== "modified") {
    return node;
  }
  const inner = withoutGroup(node.expression);
  return node.modifiers.length === 0
    ? inner
    : inner.kind === "path" && !node.modifiers.some(isReducingStep)
      ? { ...inner, messagePath: [...inner.messagePath, ...node.modifiers] }
      : node;
}

/** A number written in an expression, also a negative one */
function literalNumber(node: MessagePathExpression): number | bigint | undefined {
  const inner = withoutGroup(node);
  if (inner.kind === "unary" && inner.op !== "not") {
    const value = literalNumber(inner.operand);
    return value != undefined && inner.op === "-" ? -value : value;
  }
  return inner.kind === "literal" &&
    (typeof inner.value === "number" || typeof inner.value === "bigint")
    ? inner.value
    : undefined;
}

const SWAPPED: Partial<Record<string, OperatorType>> = {
  "==": "==",
  "!=": "!=",
  "<": ">",
  "<=": ">=",
  ">": "<",
  ">=": "<=",
};

/** `node` as a comparison of a field with a number, like `{x<2}`, if it is one */
export function fieldComparison(node: MessagePathExpression): MessagePathFilter | undefined {
  const inner = withoutGroup(node);
  const operator = inner.kind === "binary" ? SWAPPED[inner.op] : undefined;
  if (inner.kind !== "binary" || !operator) {
    return undefined;
  }
  const isSwapped = literalNumber(inner.left) != undefined;
  const [field, bound] = isSwapped ? [inner.right, inner.left] : [inner.left, inner.right];
  const path = withoutGroup(field);
  const value = literalNumber(bound);
  const read = path.kind === "path" ? pointPath(path) : undefined;
  return read && !read.part && value != undefined
    ? { ...read.comparison, operator: isSwapped ? operator : (inner.op as OperatorType), value }
    : undefined;
}

/** The numbers of a field or function, for each point */
function comparisonNumbers(
  cloud: PointLayout,
  comparison: MessagePathFilter,
  frames: PointFrames | undefined,
): FillBlock | undefined {
  const inFrame = comparisonInFrame(comparison);
  const rows = inFrame && rowsToFrame(inFrame, frames);
  if (inFrame && !rows) {
    return undefined;
  }
  const own = inFrame?.comparison ?? comparison;
  const { path, modifiers = [] } = own;
  const layout = rows ? layoutInFrame(cloud, rows) : cloud;
  const fill = comparedNumbers(layout, path, modifiers);
  return fill || onlyModifiers(modifiers)
    ? fill
    : // A part of a value like `@rpy.roll` has no fast way
      (first, count, out) => {
        for (let i = 0; i < count; i++) {
          const value = comparedValue(own, pointAt(layout, first + i), messageField);
          out[i] = toNumber(value) ?? NaN;
        }
      };
}

const constantNumber =
  (value: number): FillBlock =>
  (_first, count, out) => {
    out.fill(value, 0, count);
  };

const NO_NUMBER = constantNumber(NaN);

// eslint-disable-next-line @digitalis/no-boolean-parameters
const constantTruth = (value: boolean | undefined): FillBlock =>
  value == undefined ? NO_NUMBER : constantNumber(Number(value));

/** One number for all points: `value` after `modifiers` */
function constantOf(value: unknown, modifiers: readonly MessagePathModifier[]): FillBlock {
  let result = value;
  for (const modifier of modifiers) {
    result = result == undefined ? undefined : applyModifier(result, modifier);
  }
  const number = toNumber(result);
  return number == undefined ? NO_NUMBER : constantNumber(number);
}

const isTrue = (x: number) => Number(x !== 0 && !Number.isNaN(x));

/** As in other expressions, `%` takes the sign of the divisor */
function modulo(x: number, y: number): number {
  const rest = x % y;
  return rest !== 0 && rest < 0 !== y < 0 ? rest + y : rest;
}

/** `left operator right` for the first `count` numbers, to `left`; one loop per operator is fast */
function combineNumbers(
  operator: string,
  left: Float64Array,
  right: Float64Array,
  count: number,
): void {
  const each = (fn: (x: number, y: number) => number) => {
    for (let i = 0; i < count; i++) {
      left[i] = fn(left[i]!, right[i]!);
    }
  };
  switch (operator) {
    case "+":
      for (let i = 0; i < count; i++) {
        left[i]! += right[i]!;
      }
      break;
    case "-":
      for (let i = 0; i < count; i++) {
        left[i]! -= right[i]!;
      }
      break;
    case "*":
      for (let i = 0; i < count; i++) {
        left[i]! *= right[i]!;
      }
      break;
    case "/":
      for (let i = 0; i < count; i++) {
        left[i]! /= right[i]!;
      }
      break;
    case "%":
      each(modulo);
      break;
    case "**":
      each((x, y) => x ** y);
      break;
    case "==":
      each((x, y) => Number(x === y));
      break;
    case "!=":
      each((x, y) => Number(x !== y));
      break;
    case "<":
      each((x, y) => Number(x < y));
      break;
    case "<=":
      each((x, y) => Number(x <= y));
      break;
    case ">":
      each((x, y) => Number(x > y));
      break;
    case ">=":
      each((x, y) => Number(x >= y));
      break;
    case "and":
      each((x, y) => isTrue(x) & isTrue(y));
      break;
    case "or":
      each((x, y) => isTrue(x) | isTrue(y));
      break;
  }
}

/** The numbers `fill` gives for `count` points from `first` on */
function filledNumbers(fill: FillBlock, first: number, count: number): Float64Array {
  const numbers = new Float64Array(count);
  for (let at = 0; at < count; at += BLOCK) {
    fill(first + at, Math.min(BLOCK, count - at), numbers.subarray(at));
  }
  return numbers;
}

/** Whether numbers alone can't tell what `node` itself gives: a list, a text, a cast or the like */
function isBeyondNumbers(node: MessagePathExpression): boolean {
  switch (node.kind) {
    case "array":
      return true;
    case "literal":
      return typeof node.value === "string" || typeof node.value === "boolean";
    case "call":
      return node.args.some(isCondition);
    case "path":
      return node.messagePath.some(isOther);
    case "modified":
      return node.modifiers.some(isOther);
    case "variable":
    case "unary":
    case "binary":
      return false;
  }
}

/** Whether `step` is a function of one value that is no function of numbers, like `.float()` */
const isOther = (step: MessagePathPart) =>
  step.type === "modifier" && !isReducer(step) && !numberFunction(step) && !modifierFrame(step);

/** Whether `node` reads only fields of the point itself, not all points or another frame */
function isOfOnePoint(node: MessagePathExpression): boolean {
  return [...expressionNodes(node)].every((each) => {
    switch (each.kind) {
      case "path":
        return (
          pointPath(each)?.part == undefined &&
          each.messagePath.every(
            (step) =>
              step.type === "name" ||
              (step.type === "modifier" &&
                !modifierFrame(step) &&
                (step.args.length > 0 || !isReducer(step))),
          )
        );
      case "modified": {
        // `(t).min()` is that of all points, unlike `[x, t].min()`
        return (
          withoutGroup(each.expression).kind === "array" || !each.modifiers.some(isReducingStep)
        );
      }
      default:
        return true;
    }
  });
}

/** Calculates `node` with each point as an object, for what the fast ways don't know */
function eachPointNumbers(layout: PointLayout, node: MessagePathExpression): FillBlock {
  const numberOf = (point: unknown) => {
    const value = isCondition(node)
      ? conditionTruth(node, point)
      : evaluateExpression(node, "", point);
    return typeof value === "boolean" ? Number(value) : (toNumber(value) ?? NaN);
  };
  if (expressionPaths(node).next().done === true) {
    return constantNumber(numberOf(undefined));
  }
  return (first, count, out) => {
    for (let i = 0; i < count; i++) {
      out[i] = numberOf(pointAt(layout, first + i));
    }
  };
}

/** The number for each point; 1 and 0 for true and false, NaN where there is none */
function expressionNumbers(
  layout: PointLayout,
  node: MessagePathExpression,
  frames: PointFrames | undefined,
): FillBlock {
  if (
    node.kind !== "literal" &&
    [...expressionNodes(node)].some(isBeyondNumbers) &&
    isOfOnePoint(node)
  ) {
    return eachPointNumbers(layout, node);
  }
  switch (node.kind) {
    case "literal":
      return constantNumber(node.value == undefined ? NaN : Number(node.value));
    case "variable":
      return NO_NUMBER; // variables are filled in before
    case "path": {
      const read = pointPath(node);
      const fill = read && comparisonNumbers(layout, read.comparison, frames);
      if (!fill || !read.part) {
        return fill ?? NO_NUMBER;
      }
      // Many numbers for one point are none
      const numbers = partNumbers(layout, read, frames);
      return read.part.start === read.part.end && numbers.length === 1
        ? constantNumber(numbers[0]!)
        : NO_NUMBER;
    }
    case "call":
      return callNumbers(layout, node, frames);
    case "array":
      return NO_NUMBER;
    case "unary": {
      const fill = expressionNumbers(layout, node.operand, frames);
      const { op } = node;
      return op === "+" || (op === "-" && fill === NO_NUMBER)
        ? fill
        : (first, count, out) => {
            fill(first, count, out);
            for (let i = 0; i < count; i++) {
              out[i] = op === "-" ? -out[i]! : 1 - isTrue(out[i]!);
            }
          };
    }
    case "binary": {
      const { op, left, right } = node;
      const isArithmetic = !isCondition(node);
      // A comparison with a variable that is not set has no result
      const isUnset = [...expressionNodes(left), ...expressionNodes(right)].some(
        // eslint-disable-next-line @digitalis/strict-equality
        (each) => each.kind === "literal" && each.value === undefined,
      );
      if (!isArithmetic && op !== "and" && op !== "or" && isUnset) {
        return NO_NUMBER;
      }
      const [a, b] = [withoutGroup(left), withoutGroup(right)];
      const fillLeft = expressionNumbers(layout, left, frames);
      const fillRight = expressionNumbers(layout, right, frames);
      const isNull = (each: MessagePathExpression) =>
        // eslint-disable-next-line @digitalis/strict-equality
        each.kind === "literal" && each.value === null;
      if (!isArithmetic && (isNull(a) || isNull(b))) {
        // Every point has all fields of its cloud
        const value = (isNull(a) ? fillRight : fillLeft) === NO_NUMBER ? undefined : 0;
        return constantTruth(nullTruth(op, value));
      }
      if (op !== "and" && op !== "or") {
        if (a.kind === "literal" && b.kind === "literal" && !isArithmetic) {
          // Not as numbers, because they can be texts, like a variable
          return constantTruth(compareValues(op, a.value, b.value));
        }
        if (fillLeft === NO_NUMBER || fillRight === NO_NUMBER) {
          return NO_NUMBER;
        }
      }
      const numbers = new Float64Array(BLOCK);
      return (first, count, out) => {
        fillLeft(first, count, out);
        fillRight(first, count, numbers);
        combineNumbers(op, out, numbers, count);
      };
    }
    case "modified": {
      const { expression, modifiers } = node;
      const functions = onlyModifiers(modifiers);
      if (!functions) {
        return NO_NUMBER; // points have only numbers
      }
      if (functions.some(isReducer)) {
        const inner = withoutGroup(expression);
        const read = inner.kind === "path" ? pointPath(inner) : undefined;
        return constantOf(
          read?.part
            ? partNumbers(layout, read, frames)
            : filledNumbers(expressionNumbers(layout, inner, frames), 0, layout.count),
          functions,
        );
      }
      const fill = expressionNumbers(layout, expression, frames);
      const ofNumber = functions.map(numberFunction);
      return fill === NO_NUMBER || ofNumber.includes(undefined)
        ? NO_NUMBER
        : (first, count, out) => {
            fill(first, count, out);
            for (const fn of ofNumber) {
              for (let i = 0; i < count; i++) {
                out[i] = fn!(out[i]!);
              }
            }
          };
    }
  }
}

/** Functions that do the same as an operator between all their arguments, which has a fast loop */
const FOLDED: Partial<Record<string, string>> = { add: "+", sub: "-", mul: "*" };

/** What a function of several numbers gives for each point, like `atan2(y, x)` or `x.sub(y)` */
function callNumbers(
  layout: PointLayout,
  node: Extract<MessagePathExpression, { kind: "call" }>,
  frames: PointFrames | undefined,
): FillBlock {
  const path = callAsPath(node);
  if (path) {
    return expressionNumbers(layout, path, frames);
  }
  const fills = node.args.map((arg) => expressionNumbers(layout, arg, frames));
  if (fills.includes(NO_NUMBER)) {
    return NO_NUMBER;
  }
  const { name } = node;
  const operator = FOLDED[name];
  if (operator) {
    const [fillFirst, ...others] = fills;
    const numbers = new Float64Array(BLOCK);
    return (first, count, out) => {
      fillFirst!(first, count, out);
      for (const fill of others) {
        fill(first, count, numbers);
        combineNumbers(operator, out, numbers, count);
      }
    };
  }
  const isSeveral = Object.hasOwn(SEVERAL_VALUES, name);
  const blocks = fills.map(() => new Float64Array(BLOCK));
  const numbers = fills.map(() => 0);
  return (first, count, out) => {
    for (const [n, fill] of fills.entries()) {
      fill(first, count, blocks[n]!);
    }
    for (let i = 0; i < count; i++) {
      for (let n = 0; n < numbers.length; n++) {
        numbers[n] = blocks[n]![i]!;
      }
      const result = isSeveral
        ? SEVERAL_VALUES[name]!(numbers)
        : applyFunction({ name }, numbers[0], numbers.slice(1));
      out[i] = toNumber(result) ?? NaN;
    }
  };
}

/** The numbers of the points that a path like `points[0:9]{x>1}.t` selects */
function partNumbers(
  layout: PointLayout,
  { comparison, part }: PointPath,
  frames: PointFrames | undefined,
): Float64Array {
  const { start = 0, end = Infinity, filters = [] } = part ?? {};
  const { first, last } = sliceIndexRange(start, end, layout.count);
  const selection = new PointSelection(layout).select(first, last, filters, frames);
  if (selection.length === 0) {
    return new Float64Array();
  }
  const count = last - first + 1;
  const numbers = pointNumbers(layout, comparison, { first, count, frames });
  return Float64Array.from(
    { length: selection.length },
    (_, i) => numbers[selection.indexAt(i) - first]!,
  );
}

/** The points for which `node` is `wanted`: neither true nor false where there is no value */
function expressionMask(
  layout: PointLayout,
  node: MessagePathExpression,
  frames: PointFrames | undefined,
  wanted: Wanted,
): PointMask {
  const { count } = layout;
  const inner = withoutGroup(node);
  if (inner.kind === "unary" && inner.op === "not") {
    return expressionMask(layout, inner.operand, frames, opposite(wanted));
  }
  if (inner.kind === "binary" && (inner.op === "and" || inner.op === "or")) {
    return combinedMask(
      inner.op,
      [inner.left, inner.right].map((each) => expressionMask(layout, each, frames, wanted)),
      wanted,
    );
  }
  const comparison = fieldComparison(inner);
  if (comparison) {
    return pointFilterMask(layout, comparison, frames, wanted);
  }
  const fill = expressionNumbers(layout, inner, frames);
  // A value that is not a number is false, while a comparison with one has no result
  const isNaNFalse = !isCondition(inner) && fill !== NO_NUMBER;
  const mask = newPointMask(count);
  const block = new Float64Array(BLOCK);
  for (let first = 0; first < count; first += BLOCK) {
    const size = Math.min(BLOCK, count - first);
    fill(first, size, block);
    for (let i = 0; i < size; i++) {
      const x = block[i]!;
      block[i] = wanted === "true" ? isTrue(x) : Number(x === 0 || (isNaNFalse && Number.isNaN(x)));
    }
    maskValues(block, first, size, 1, 1, mask);
  }
  return mask;
}

/**
 * Which points a mask has: those for which a filter is true, or false, as for `not`. Points for
 * which it is neither, because there is nothing to compare, are in none of the two.
 */
export type Wanted = "true" | "false";

export const opposite = (wanted: Wanted): Wanted => (wanted === "true" ? "false" : "true");

/** `a and b` is true if both are, and false if one of them is; `or` the other way around */
export const needsBoth = (op: "and" | "or", wanted: Wanted): boolean =>
  (op === "and") === (wanted === "true");

/** The masks of the operands of `op` in one, each for the same `wanted` */
function combinedMask(
  op: "and" | "or",
  [first, ...others]: readonly PointMask[],
  wanted: Wanted,
): PointMask {
  const isBoth = needsBoth(op, wanted);
  const result = first!;
  for (const mask of others) {
    for (let i = 0; i < result.length; i++) {
      result[i] = isBoth ? result[i]! & mask[i]! : result[i]! | mask[i]!;
    }
  }
  return result;
}

/** Tests each point as an object, for what the fast ways don't know */
function slowMask(layout: PointLayout, filter: MessagePathFilter, wanted: Wanted): PointMask {
  const mask = newPointMask(layout.count);
  for (let i = 0; i < layout.count; i++) {
    if (comparisonsTruth(filter, pointAt(layout, i)) === (wanted === "true")) {
      mask[i >>> 5]! |= 1 << (i & 31);
    }
  }
  return mask;
}

/** A bare field: true when set and not 0 or NaN */
const TRUTH: FilterRange = { lo: 0, hi: 0, isInverted: true };

function truthMask(layout: PointLayout, filter: MessagePathFilter, wanted: Wanted): PointMask {
  const column = filter.path.length === 1 ? layout.columns.get(filter.path[0]!) : undefined;
  if (!column || filter.modifiers) {
    return slowMask(layout, filter, wanted);
  }
  const isNotZero = columnMask(layout, column, TRUTH);
  const isNumber = columnMask(layout, column, { lo: -Infinity, hi: Infinity, isInverted: false });
  const mask = andPointMasks(isNotZero, isNumber);
  return wanted === "true" ? mask : invertMask(mask, layout.count);
}

/**
 * The points `filter` matches, the same as `filterMatches` for each point as an object, except that
 * an expression can use all of them, as in `(t).@min`. Variables
 * must be filled in. A comparison in a frame that is not in `frames` has no value to compare. For
 * `wanted` "false", the points for which it is false, which are not all others.
 */
export function pointFilterMask(
  layout: PointLayout,
  filter: MessagePathFilter,
  frames?: PointFrames,
  wanted: Wanted = "true",
): PointMask {
  const { count } = layout;
  const { logic, path, modifiers = [], expression } = filter;
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  const allIf = (truth: boolean | undefined) =>
    truth === (wanted === "true")
      ? trimMask(newPointMask(count).fill(0xffffffff), count)
      : newPointMask(count);
  if (expression) {
    return isTest(expression)
      ? expressionMask(layout, expression, frames, wanted)
      : newPointMask(count);
  }
  const inFrame = comparisonInFrame(filter);
  if (inFrame) {
    const rows = rowsToFrame(inFrame, frames);
    const placed = rows ? layoutInFrame(layout, rows) : { ...layout, columns: new Map() };
    return pointFilterMask(placed, inFrame.comparison, undefined, wanted);
  }
  if (logic) {
    const operandsWanted = logic.op === "not" ? opposite(wanted) : wanted;
    const masks = logic.operands.map((operand) =>
      pointFilterMask(layout, operand, frames, operandsWanted),
    );
    return logic.op === "not" ? masks[0]! : combinedMask(logic.op, masks, wanted);
  }
  // The same for every point: an unfinished filter, or one of a field the cloud does not have
  // eslint-disable-next-line @digitalis/strict-equality
  const isIncomplete = filter.value === undefined || filter.isEnum === true;
  const isBare = isBareField(filter);
  const isMissing = path.length > 0 && !(path.length === 1 && layout.columns.has(path[0]!));
  if ((isIncomplete && !isBare) || isMissing || count === 0) {
    return allIf(comparisonsTruth(filter, {}));
  }
  if (modifiers.some(isArrayReducer)) {
    // One number for all points, like `t.@min`, or none
    const [value = NaN] = pointNumbers(layout, filter, { count: 1 });
    const all = { ...filter, path: ["value"], modifiers: undefined };
    return allIf(comparisonsTruth(all, { value: Number.isNaN(value) ? undefined : value }));
  }
  if (isBare) {
    return truthMask(layout, filter, wanted);
  }
  const range = filterRange(filter);
  const column =
    modifiers.length === 0 && path.length === 1 ? layout.columns.get(path[0]!) : undefined;
  if (!range) {
    return slowMask(layout, filter, wanted);
  }
  const wantedRange = wanted === "true" ? range : { ...range, isInverted: !range.isInverted };
  if (column) {
    return columnMask(layout, column, wantedRange);
  }
  const [norm, ...others] = modifiers;
  const isDistance =
    path.length === 0 &&
    others.length === 0 &&
    norm?.type === "modifier" &&
    norm.args.length === 0 &&
    isNorm(norm);
  const distances = isDistance ? distanceMask(layout, wantedRange) : undefined;
  if (distances) {
    return distances;
  }
  const fill = comparedNumbers(layout, path, modifiers);
  if (!fill) {
    return slowMask(layout, filter, wanted);
  }
  const mask = newPointMask(count);
  const block = new Float64Array(BLOCK);
  for (let first = 0; first < count; first += BLOCK) {
    const size = Math.min(BLOCK, count - first);
    fill(first, size, block);
    maskValues(block, first, size, range.lo, range.hi, mask);
  }
  return wantedRange.isInverted ? invertMask(mask, count) : mask;
}

/** The points in both masks, written to `mask` */
export function andPointMasks(mask: PointMask, other: PointMask): PointMask {
  for (let i = 0; i < mask.length; i++) {
    mask[i]! &= other[i]!;
  }
  return mask;
}

/** The points all `filters` match, or undefined without filters */
export function pointFiltersMask(
  layout: PointLayout,
  filters: readonly MessagePathFilter[],
  frames?: PointFrames,
): PointMask | undefined {
  let result: PointMask | undefined;
  for (const filter of filters) {
    const mask = pointFilterMask(layout, filter, frames);
    result = result ? andPointMasks(mask, result) : mask;
  }
  return result;
}

/**
 * Some or all points of a cloud. The array `list` creates a point only when it is read, so a path
 * over a million points does not create a million objects.
 */
export class PointSelection {
  public readonly layout: PointLayout;
  /** Undefined for all points */
  readonly #mask: PointMask | undefined;
  #indexes: Uint32Array | undefined;
  #list: readonly Record<string, number>[] | undefined;
  public readonly length: number;

  public constructor(layout: PointLayout, mask?: PointMask) {
    this.layout = layout;
    this.#mask = mask;
    this.length = mask ? countPoints(mask) : layout.count;
  }

  /** Which point of the cloud element `i` is */
  public indexAt(i: number): number {
    if (!this.#mask) {
      return i;
    }
    this.#indexes ??= pointIndexes(this.#mask);
    return this.#indexes[i]!;
  }

  /** The points from `first` to `last` that match all `filters` */
  public select(
    first: number,
    last: number,
    filters: readonly MessagePathFilter[],
    frames?: PointFrames,
  ): PointSelection {
    const { count } = this.layout;
    let mask = pointFiltersMask(this.layout, filters, frames);
    const isPart = first > 0 || last < this.length - 1;
    if (this.#mask || isPart) {
      const range = newPointMask(count);
      // As in any array, there is nothing at `[1.5]`, which a variable can ask for
      for (let i = first; Number.isInteger(first) && i <= last; i++) {
        const index = this.indexAt(i);
        range[index >>> 5]! |= 1 << (index & 31);
      }
      mask = mask ? mask.map((word, i) => word & range[i]!) : range;
    }
    return new PointSelection(this.layout, mask);
  }

  /** The number each point has in the field `name`, or undefined if the cloud has no such field */
  public numbers(name: string): Float64Array | undefined {
    const column = this.layout.columns.get(name);
    if (!column) {
      return undefined;
    }
    const { count } = this.layout;
    const out = new Float64Array(this.length);
    if (!this.#mask) {
      readColumn(this.layout, column, 0, count, out);
      return out;
    }
    const mask = this.#mask;
    const block = new Float64Array(BLOCK);
    let n = 0;
    for (let first = 0; first < count; first += BLOCK) {
      const size = Math.min(BLOCK, count - first);
      readColumn(this.layout, column, first, size, block);
      for (let w = 0; w < size; w += 32) {
        let word = mask[(first + w) >>> 5]!;
        while (word !== 0) {
          out[n++] = block[w + 31 - Math.clz32(word & -word)]!;
          word &= word - 1;
        }
      }
    }
    return out;
  }

  /** The points as an array of objects, each created when it is read */
  public list(): readonly Record<string, number>[] {
    if (!this.#list) {
      const at = (key: string | symbol) => {
        const i = typeof key === "string" && /^\d+$/.test(key) ? Number(key) : -1;
        return i >= 0 && i < this.length ? i : undefined;
      };
      this.#list = new Proxy<Record<string, number>[]>([], {
        get: (target, key, receiver) => {
          if (key === "length") {
            return this.length;
          }
          const i = at(key);
          return i != undefined
            ? pointAt(this.layout, this.indexAt(i))
            : (Reflect.get(target, key, receiver) as unknown);
        },
        has: (target, key) => at(key) != undefined || Reflect.has(target, key),
        ownKeys: () => [...Array(this.length).keys()].map(String).concat("length"),
        getOwnPropertyDescriptor: (target, key) => {
          const i = at(key);
          if (key === "length") {
            return { value: this.length, writable: true, enumerable: false, configurable: false };
          }
          return i != undefined
            ? {
                value: pointAt(this.layout, this.indexAt(i)),
                writable: true,
                enumerable: true,
                configurable: true,
              }
            : Reflect.getOwnPropertyDescriptor(target, key);
        },
        set: () => false,
        deleteProperty: () => false,
        defineProperty: () => false,
      });
      selections.set(this.#list, this);
    }
    return this.#list;
  }
}

const selections = new WeakMap<object, PointSelection>();

/** The points behind an array made by `PointSelection.list()`; undefined for any other value */
export function pointSelection(value: unknown): PointSelection | undefined {
  return typeof value === "object" && value != undefined ? selections.get(value) : undefined;
}

/** Turns a compressed cloud into one `pointLayout` reads, or undefined if it isn't one it knows */
export type PointCloudDecoder = (message: object) => unknown;

const decoders = new Set<PointCloudDecoder>();

/** Lets paths read the points of a compressed cloud. A decoder caches what it decodes. */
export function addPointCloudDecoder(decoder: PointCloudDecoder): void {
  decoders.add(decoder);
}

const cloudPoints = new WeakMap<object, readonly Record<string, number>[]>();

/** The array `points` of a point cloud message; undefined if `message` isn't one */
export function pointsOf(message: object): readonly Record<string, number>[] | undefined {
  const cached = cloudPoints.get(message);
  if (cached) {
    return cached;
  }
  let layout = pointLayout(message);
  if (!layout) {
    for (const decode of decoders) {
      layout = pointLayout(decode(message));
      if (layout) {
        break;
      }
    }
  }
  if (!layout) {
    return undefined;
  }
  const list = new PointSelection(layout).list();
  cloudPoints.set(message, list);
  return list;
}

/** Field `name` of a message, or of a point cloud also its `points` */
export function messageField(message: object, name: string): unknown {
  const value = (message as Record<string, unknown>)[name];
  return value == undefined && name === POINTS ? pointsOf(message) : value;
}
