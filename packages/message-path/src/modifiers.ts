// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { hasStampStructure, messageDelay } from "./delay";
import { FrameTarget, valueInFrame } from "./frames";
import {
  MessagePath,
  MessagePathModifier,
  MessagePathModifierArg,
  MessagePathPart,
  MessagePathStructureItem,
  MessagePathStructureItemMessage,
  MessagePathTopicArg,
} from "./types";
import { isArrayLike, toNumber } from "./values";

/** Value of a field of another topic, paired with the message being modified */
export type ResolveTopicArg = (arg: Readonly<MessagePathTopicArg>) => number | undefined;

/** When the message being modified was received */
export type ReceiveTime = { readonly sec: number; readonly nsec: number };

export function isTopicArg(arg: MessagePathModifierArg): arg is Readonly<MessagePathTopicArg> {
  return typeof arg === "object" && "topicName" in arg;
}

/**
 * What the docs and the autocomplete list show for a modifier. Part of every modifier's definition
 * below, so one with missing, empty or copied docs doesn't compile.
 */
export type ModifierDocs<Name extends string = string> = {
  /** One short sentence ending with a period: what it gives. */
  help: `${string} ${string}.`;
  /** A path that uses it. */
  example: `/${string}@${Name}${string}`;
  /**
   * What the autocomplete list offers, e.g. `round(2)`; the name by default. Empty for old names
   * that only keep saved layouts working.
   */
  suggest?: readonly string[];
};

/** Checks each modifier's docs against its own name, which a plain Record can't. */
export function defineModifiers<Extra>() {
  return <Name extends string>(modifiers: {
    [N in Name]: ModifierDocs<N> & Extra;
  }): Record<string, ModifierDocs & Extra> => modifiers;
}

/**
 * Time-series modifiers, computed across messages by the panels that support them. At most one per
 * path (plus a leading `.@unwrap`), followed only by scalar modifiers, see `MessagePath.modifier`.
 */
const STREAM = defineModifiers<unknown>()({
  derivative: {
    help: "Change per second since the previous message.",
    example: "/odom.twist.twist.linear.x.@derivative",
  },
  delta: {
    help: "Change since the previous message.",
    example: "/battery.voltage.@delta",
  },
  timedelta: {
    help: "Seconds since the previous message.",
    example: "/odom.pose.pose.position.x.@timedelta",
  },
  integral: {
    help: "Running total over time, e.g. a distance from a speed.",
    example: "/odom.twist.twist.linear.x.@integral",
  },
  unwrap: {
    help: "Removes the jumps of an angle in radians that wraps around, so it changes smoothly.",
    example: "/imu.yaw.@unwrap",
  },
});

export const STREAM_MODIFIERS: readonly string[] = Object.keys(STREAM);

const TURN = 2 * Math.PI;

/**
 * `.@unwrap`: the angle (radians) moved by whole turns to within half a turn of `previous`, the
 * unwrapped angle before it.
 */
function unwrapAngle(angle: number, previous: number | undefined): number {
  return previous == undefined ? angle : angle - TURN * Math.round((angle - previous) / TURN);
}

/** What a time-series modifier remembers of the samples before. */
export type StreamState = {
  hasPrev: boolean;
  prevX: number;
  prevY: number;
  integral: number;
  /** last unwrapped angle, kept across gaps so turns are not lost */
  unwrapped?: number;
};

export function newStreamState(): StreamState {
  return { hasPrev: false, prevX: 0, prevY: 0, integral: 0 };
}

/**
 * Applies a time-series modifier like `.@delta`, and the scalar modifiers after it, to the samples
 * [from, to) of `ys` at `xs` seconds and writes the results to `out`. NaN where there is none: at
 * the first sample, or at and right after a NaN sample (a gap). `state` continues over calls.
 */
export function applyStreamModifier(
  state: StreamState,
  path: Readonly<Pick<MessagePath, "modifier" | "unwrapFirst" | "modifiersAfter">>,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  from: number,
  to: number,
  out: { [index: number]: number },
): void {
  const { modifier, unwrapFirst, modifiersAfter = [] } = path;
  const isUnwrapped = unwrapFirst === true || modifier === "unwrap";
  for (let i = from; i < to; i++) {
    const x = xs[i]!;
    let y = ys[i]!;
    if (isUnwrapped && Number.isFinite(y)) {
      y = unwrapAngle(y, state.unwrapped);
      state.unwrapped = y;
    }
    const valid = !Number.isNaN(x) && !Number.isNaN(y);
    let result = Number.NaN;
    if (valid) {
      switch (modifier) {
        case "derivative":
          result =
            state.hasPrev && x !== state.prevX ? (y - state.prevY) / (x - state.prevX) : Number.NaN;
          break;
        case "delta":
          result = state.hasPrev ? y - state.prevY : Number.NaN;
          break;
        case "timedelta":
          result = state.hasPrev ? x - state.prevX : Number.NaN;
          break;
        case "integral":
          // Trapezoidal rule. Gaps (NaN) and infinite values contribute nothing.
          if (state.hasPrev && Number.isFinite(y) && Number.isFinite(state.prevY)) {
            state.integral += ((y + state.prevY) / 2) * (x - state.prevX);
          }
          result = state.integral;
          break;
        case "unwrap":
          result = y;
          break;
      }
    }
    for (const after of modifiersAfter) {
      const modified = Number.isNaN(result) ? result : applyModifier(result, after);
      result = typeof modified === "number" ? modified : Number.NaN;
    }
    state.hasPrev = valid;
    state.prevX = x;
    state.prevY = y;
    out[i] = result;
  }
}

/** `.@max_age(0.5)` limits the age of other topics' values, see `topicArgMaxAge`. */
export const MAX_AGE = "max_age";

/** Modifiers that change how other topics' values in the path are looked up, not the value. */
const TOPICS = defineModifiers<unknown>()({
  [MAX_AGE]: {
    help: "Leaves out values where another topic's value is older than this many seconds.",
    example: "/a.x.@sub(/b.x).@max_age(0.5)",
    suggest: ["max_age(1)"],
  },
});

/** `.@delay`: how late the message came, see `messageDelay`. */
export const DELAY = "delay";

/** Modifiers that compare a stamp with the time the message was received. */
const TIME = defineModifiers<unknown>()({
  [DELAY]: {
    help: "Seconds from the message's stamp until it was received. Below 0, the clocks differ.",
    example: "/imu.@delay",
  },
});

/** `.@in("map")`: a position in another frame. Needs transforms, see `FrameTarget`. */
export const IN_FRAME = "in";

const FRAMES = defineModifiers<unknown>()({
  [IN_FRAME]: {
    help: "A position or a pose in another frame, at the time of the message.",
    example: '/odom.pose.pose.@in("map").position',
    suggest: ['in("map")'],
  },
});

/** The frame that `modifier` changes to, if it does and the frame is known */
export function modifierFrame({
  name,
  args,
}: Pick<MessagePathModifier, "name" | "args">): string | undefined {
  const [frame] = args;
  return name === IN_FRAME && args.length === 1 && typeof frame === "object" && "text" in frame
    ? frame.text
    : undefined;
}

/** The filled in target of `.@in("map")` */
export function modifierTarget({ name, args }: MessagePathModifier): FrameTarget | undefined {
  const [frame] = args;
  return name === IN_FRAME && args.length === 1 && typeof frame === "object" && "text" in frame
    ? frame.target
    : undefined;
}

/** Intrinsic Euler orders of the quaternion-to-Euler modifiers. */
type EulerOrder = "rpy" | "ypr" | "yrp";

const DEG_PER_RAD = 180 / Math.PI;

/** Modifiers of one number, or of each element of a numeric array. */
const SCALAR = defineModifiers<{ fn: (x: number) => number }>()({
  abs: {
    fn: Math.abs,
    help: "Distance from zero, without the sign.",
    example: "/odom.twist.twist.linear.x.@abs",
  },
  negative: {
    fn: (x) => -x,
    help: "Flips the sign.",
    example: "/odom.pose.pose.position.y.@negative",
  },
  sign: {
    fn: Math.sign,
    help: "-1, 0 or 1 for a negative value, zero or a positive value.",
    example: "/cmd_vel.angular.z.@sign",
  },
  ceil: {
    fn: Math.ceil,
    help: "Rounds up to a whole number.",
    example: "/battery.percentage.@ceil",
  },
  floor: {
    fn: Math.floor,
    help: "Rounds down to a whole number.",
    example: "/battery.percentage.@floor",
  },
  trunc: {
    fn: Math.trunc,
    help: "Drops the decimals.",
    example: "/battery.voltage.@trunc",
  },
  sqrt: {
    fn: Math.sqrt,
    help: "Square root.",
    example: "/gps/fix.position_covariance[0].@sqrt",
  },
  log: {
    fn: Math.log,
    help: "Natural logarithm.",
    example: "/a.x.@log",
  },
  log1p: {
    fn: Math.log1p,
    help: "Natural logarithm of 1 plus the value. Exact for tiny values.",
    example: "/a.x.@log1p",
  },
  log2: {
    fn: Math.log2,
    help: "Logarithm to base 2.",
    example: "/a.x.@log2",
  },
  log10: {
    fn: Math.log10,
    help: "Logarithm to base 10.",
    example: "/a.x.@log10",
  },
  sin: {
    fn: Math.sin,
    help: "Sine of an angle in radians.",
    example: "/a.angle.@sin",
  },
  cos: {
    fn: Math.cos,
    help: "Cosine of an angle in radians.",
    example: "/a.angle.@cos",
  },
  tan: {
    fn: Math.tan,
    help: "Tangent of an angle in radians.",
    example: "/a.angle.@tan",
  },
  asin: {
    fn: Math.asin,
    help: "Arcsine, in radians.",
    example: "/a.x.@asin",
  },
  acos: {
    fn: Math.acos,
    help: "Arccosine, in radians.",
    example: "/a.x.@acos",
  },
  atan: {
    fn: Math.atan,
    help: "Arctangent, in radians.",
    example: "/a.x.@atan",
  },
  degrees: {
    fn: (x) => x * DEG_PER_RAD,
    help: "Radians to degrees.",
    example: "/odom.pose.pose.orientation.@rpy.yaw.@degrees",
  },
  radians: {
    fn: (x) => x / DEG_PER_RAD,
    help: "Degrees to radians.",
    example: "/a.angle_deg.@radians",
  },
  wrap_angle: {
    fn: (x) => {
      const wrapped = (x + Math.PI) % (2 * Math.PI);
      return (wrapped < 0 ? wrapped + 2 * Math.PI : wrapped) - Math.PI;
    },
    help: "Brings an angle in radians into the range from -π to π.",
    example: "/a.angle.@wrap_angle",
  },
  // Legacy names from the Plot panel
  deg2rad: {
    fn: (x) => x / DEG_PER_RAD,
    help: "Old name of `.@radians`.",
    example: "/a.angle_deg.@deg2rad",
    suggest: [],
  },
  rad2deg: {
    fn: (x) => x * DEG_PER_RAD,
    help: "Old name of `.@degrees`.",
    example: "/a.angle.@rad2deg",
    suggest: [],
  },
});

/** Modifiers of one number, or of each element of a numeric array, with arguments. */
const ARITHMETIC = defineModifiers<{ fn: (x: number, args: number[]) => number }>()({
  add: {
    fn: (x, args) => args.reduce((acc, a) => acc + a, x),
    help: "Adds each argument.",
    example: "/a.x.@add(1.5)",
    suggest: ["add(1)"],
  },
  sub: {
    fn: (x, args) => args.reduce((acc, a) => acc - a, x),
    help: "Subtracts each argument.",
    example: "/a.x.@sub(/b.x)",
    suggest: ["sub(1)"],
  },
  mul: {
    fn: (x, args) => args.reduce((acc, a) => acc * a, x),
    help: "Multiplies by each argument.",
    example: "/odom.twist.twist.linear.x.@mul(3.6)",
    suggest: ["mul(1)"],
  },
  div: {
    fn: (x, args) => args.reduce((acc, a) => (a === 0 ? NaN : acc / a), x),
    help: "Divides by each argument. Dividing by 0 gives no value.",
    example: "/a.x.@div($scale)",
    suggest: ["div(1)"],
  },
  round: {
    fn: (x, [precision = 0]) => {
      const factor = 10 ** precision;
      return Math.round(x * factor) / factor;
    },
    help: "Rounds to that many decimals, or to a whole number without an argument.",
    example: "/battery.voltage.@round(2)",
    suggest: ["round(2)"],
  },
});

// Reducers count with an index: for...of over 5M points takes three times as long
/* eslint-disable @typescript-eslint/prefer-for-of */

function sumOf(values: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
  }
  return sum;
}

function sumOfSquares(values: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]! * values[i]!;
  }
  return sum;
}

/** Modifiers that combine an array, or their arguments, into one number. */
const REDUCERS = defineModifiers<{ fn: (values: ArrayLike<number>) => number | undefined }>()({
  sum: {
    fn: sumOf,
    help: "Sum of an array, or of the fields named as arguments.",
    example: "/a.@sum(left, right)",
  },
  product: {
    fn: (v) => {
      let product = 1;
      for (let i = 0; i < v.length; i++) {
        product *= v[i]!;
      }
      return product;
    },
    help: "Product of an array, or of the fields named as arguments.",
    example: "/camera/front.@product(width, height)",
  },
  mean: {
    fn: (v) => (v.length > 0 ? sumOf(v) / v.length : undefined),
    help: "Average of an array, or of the fields named as arguments.",
    example: "/a.values.@mean",
  },
  rms: {
    fn: (v) => (v.length > 0 ? Math.sqrt(sumOfSquares(v) / v.length) : undefined),
    help: "Root mean square of an array, or of the fields named as arguments.",
    example: "/a.values.@rms",
  },
  min: {
    // Not Math.min(...v): it throws a RangeError on very large arrays
    fn: (v) => {
      let min = Infinity;
      for (let i = 0; i < v.length; i++) {
        min = Math.min(min, v[i]!);
      }
      return v.length > 0 ? min : undefined;
    },
    help: "Smallest of an array or of the fields named. With numbers, an upper limit: `.@min(10)`.",
    example: "/scan.ranges.@min",
    suggest: ["min(0)", "min"],
  },
  max: {
    fn: (v) => {
      let max = -Infinity;
      for (let i = 0; i < v.length; i++) {
        max = Math.max(max, v[i]!);
      }
      return v.length > 0 ? max : undefined;
    },
    help: "Largest of an array or of the fields named. With numbers, a lower limit: `.@max(0)`.",
    example: "/scan.ranges.@max",
    suggest: ["max(0)", "max"],
  },
});

/* eslint-enable @typescript-eslint/prefer-for-of */

// Own-property lookup so user-typed names like `valueOf` or `__proto__` don't hit Object.prototype
function own<T>(table: Record<string, T>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

/** Functions like `.@min` that make one number of an array of numbers */
export const ARRAY_REDUCERS: readonly string[] = Object.keys(REDUCERS);

/** Whether `part` makes one number of many, like `.@min` but not the limit `.@min(3)` */
export function isArrayReducer(part: MessagePathPart): boolean {
  return part.type === "modifier" && part.args.length === 0 && ARRAY_REDUCERS.includes(part.name);
}

export const FLOAT64_STRUCTURE: MessagePathStructureItem = {
  structureType: "primitive",
  primitiveType: "float64",
  datatype: "",
};

function messageStructure(datatype: string, names: string[]): MessagePathStructureItemMessage {
  return {
    structureType: "message",
    datatype,
    nextByName: Object.fromEntries(names.map((name) => [name, FLOAT64_STRUCTURE])),
  };
}

const POSITION_STRUCTURE = messageStructure("digitalis.modifier.Position", ["x", "y", "z"]);
const RPY_STRUCTURE = messageStructure("digitalis.modifier.EulerAngles", ["roll", "pitch", "yaw"]);
const QUATERNION_STRUCTURE = messageStructure("digitalis.modifier.Quaternion", [
  "x",
  "y",
  "z",
  "w",
]);

export function isNumericStructure(item: MessagePathStructureItem | undefined): boolean {
  return (
    item?.structureType === "primitive" &&
    item.primitiveType !== "string" &&
    item.primitiveType !== "bool"
  );
}

function hasNumericFields(item: MessagePathStructureItem, names: string[]): boolean {
  return (
    item.structureType === "message" &&
    names.every((name) => isNumericStructure(item.nextByName[name]))
  );
}

function isNumericArray(item: MessagePathStructureItem): boolean {
  return item.structureType === "array" && isNumericStructure(item.next);
}

/** Modifiers of a whole array or message, with no arguments. */
const STRUCTURAL = defineModifiers<{
  fn: (value: unknown) => unknown;
  /** Structure of the result */
  result: MessagePathStructureItem;
  /** Whether it applies to a value of this structure */
  fits: (input: MessagePathStructureItem) => boolean;
}>()({
  length: {
    fn: (value) => (isArrayLike(value) ? value.length : undefined),
    result: FLOAT64_STRUCTURE,
    fits: (input) => input.structureType === "array",
    help: "Number of elements in an array.",
    example: "/detections.objects.@length",
  },
  norm: {
    fn: norm,
    result: FLOAT64_STRUCTURE,
    fits: hasNorm,
    help: "Length of a vector: its `x`, `y` and `z` fields, or a numeric array. `.@norm(x, y)` takes only these fields.",
    example: "/odom.twist.twist.linear.@norm",
  },
  magnitude: {
    fn: norm,
    result: FLOAT64_STRUCTURE,
    fits: hasNorm,
    help: "Same as `.@norm`.",
    example: "/imu.linear_acceleration.@magnitude",
    suggest: [],
  },
  rpy: {
    ...eulerModifier("rpy"),
    help: "Quaternion to `roll`, `pitch` and `yaw` in radians, rotating about X, then Y, then Z.",
    example: "/odom.pose.pose.orientation.@rpy.yaw",
  },
  ypr: {
    ...eulerModifier("ypr"),
    help: "Like `.@rpy`, rotating about Z, then Y, then X. The usual order for a robot's heading.",
    example: "/odom.pose.pose.orientation.@ypr.yaw",
  },
  yrp: {
    ...eulerModifier("yrp"),
    help: "Like `.@rpy`, rotating about Z, then X, then Y.",
    example: "/odom.pose.pose.orientation.@yrp.yaw",
  },
  quat: {
    fn: (value) => {
      const rpy = fields(value, ["roll", "pitch", "yaw"]);
      return rpy && yprToQuaternion(rpy);
    },
    result: QUATERNION_STRUCTURE,
    fits: (input) => hasNumericFields(input, ["roll", "pitch", "yaw"]),
    help: "`roll`, `pitch` and `yaw` in radians to a quaternion, rotating about Z, then Y, then X. The inverse of `.@ypr`.",
    example: "/imu/tilt.@quat.w",
  },
});

function eulerModifier(order: EulerOrder) {
  return {
    fn: (value: unknown) => {
      const quaternion = fields(value, ["x", "y", "z", "w"]);
      return quaternion && quaternionToEuler(quaternion, order);
    },
    result: RPY_STRUCTURE,
    fits: (input: MessagePathStructureItem) => hasNumericFields(input, ["x", "y", "z", "w"]),
  };
}

function hasNorm(input: MessagePathStructureItem): boolean {
  return isNumericArray(input) || hasNumericFields(input, ["x", "y"]);
}

/** Every modifier by kind, e.g. `abs` in `scalar`: what the docs list. */
export const MODIFIERS_BY_KIND = {
  scalar: SCALAR,
  arithmetic: ARITHMETIC,
  reducer: REDUCERS,
  structural: STRUCTURAL,
  time: TIME,
  topics: TOPICS,
  frames: FRAMES,
  stream: STREAM,
} as const satisfies Record<string, Readonly<Record<string, ModifierDocs>>>;

/** The docs of a modifier by its name or an autocomplete suggestion like `round(2)`. */
export function modifierDocs(suggestion: string): ModifierDocs | undefined {
  const name = suggestion.split("(")[0]!;
  for (const modifiers of Object.values(MODIFIERS_BY_KIND)) {
    const docs = own<ModifierDocs>(modifiers, name);
    if (docs) {
      return docs;
    }
  }
  return undefined;
}

/** Result structure of applying a per-element modifier to a number or numeric array. */
function mapNumericStructure(
  input: MessagePathStructureItem,
): MessagePathStructureItem | undefined {
  if (isNumericStructure(input)) {
    return FLOAT64_STRUCTURE;
  }
  return isNumericArray(input)
    ? { structureType: "array", next: FLOAT64_STRUCTURE, datatype: "" }
    : undefined;
}

/** What `.@in("map")` gives for a position or a pose */
function structureInFrame(
  input: MessagePathStructureItemMessage,
): MessagePathStructureItemMessage | undefined {
  const { position, orientation } = input.nextByName;
  if (isPosition(input)) {
    return POSITION_STRUCTURE;
  }
  return position?.structureType === "message" && isPosition(position) && orientation
    ? { ...input, nextByName: { position: POSITION_STRUCTURE, orientation } }
    : undefined;
}

function isPosition({ nextByName, isInFrame, datatype }: MessagePathStructureItemMessage): boolean {
  return (
    isInFrame === true ||
    (["x", "y", "z"].every((name) => isNumericStructure(nextByName[name])) &&
      nextByName.w == undefined &&
      // In ROS a direction or speed, which doesn't move with the origin
      !/^geometry_msgs\/(msg\/)?Vector3$/.test(datatype))
  );
}

/**
 * Structure of a modifier's result, mirroring `applyModifier`. Returns undefined for unknown
 * modifiers and for modifiers that do not apply to `input`. An undefined `input` (unknown schema)
 * accepts any known modifier.
 */
export function modifierResultStructure(
  modifier: Pick<MessagePathModifier, "name" | "args">,
  input: MessagePathStructureItem | undefined,
): MessagePathStructureItem | undefined {
  const { name } = modifier;
  const hasArgs = modifier.args.length > 0;
  if (name === MAX_AGE) {
    return modifier.args.length === 1 ? (input ?? FLOAT64_STRUCTURE) : undefined;
  }
  if (name === DELAY) {
    return !hasArgs && (input == undefined || hasStampStructure(input))
      ? FLOAT64_STRUCTURE
      : undefined;
  }
  if (name === IN_FRAME) {
    const isFrame =
      modifier.args.length === 1 &&
      (modifierFrame(modifier) != undefined || isVariableArg(modifier.args[0]!));
    return isFrame && input?.structureType === "message" ? structureInFrame(input) : undefined;
  }
  const isElementWise =
    (own(SCALAR, name) != undefined && !hasArgs) ||
    (own(ARITHMETIC, name) != undefined && (hasArgs || name === "round"));
  const isReducer = own(REDUCERS, name) != undefined || (isNorm(name) && hasArgs);
  const structural = own(STRUCTURAL, name);
  if (input == undefined) {
    return structural?.result ?? (isElementWise || isReducer ? FLOAT64_STRUCTURE : undefined);
  }
  if (isElementWise) {
    return mapNumericStructure(input);
  }
  if (isReducer) {
    if (!hasArgs) {
      return isNumericArray(input) ? FLOAT64_STRUCTURE : undefined;
    }
    if (input.structureType === "message") {
      return FLOAT64_STRUCTURE;
    }
    return name === "min" || name === "max" ? mapNumericStructure(input) : undefined;
  }
  return structural?.fits(input) === true ? structural.result : undefined;
}

const SUGGESTIONS = [SCALAR, ARITHMETIC, REDUCERS, STRUCTURAL, TIME, TOPICS].flatMap((modifiers) =>
  Object.entries<ModifierDocs>(modifiers).flatMap(([name, { suggest }]) => suggest ?? [name]),
);

/** Autocomplete suggestions for a modifier applied to a value with the given structure. */
export function modifierSuggestions(
  input: MessagePathStructureItem | undefined,
  { streamModifiers }: { streamModifiers: boolean },
): string[] {
  const result = SUGGESTIONS.filter((suggestion) => {
    const [name = "", args] = suggestion.split("(");
    if (args != undefined && input?.structureType === "message") {
      // Templates with numeric arguments make no sense for messages
      return false;
    }
    return (
      modifierResultStructure({ name, args: args != undefined ? [0] : [] }, input) != undefined
    );
  });
  if (input?.structureType === "message" && structureInFrame(input)) {
    result.push(`${IN_FRAME}("map")`);
  }
  if (streamModifiers && (input == undefined || isNumericStructure(input))) {
    for (const modifier of STREAM_MODIFIERS) {
      result.push(modifier);
    }
  }
  return result;
}

const isNorm = (name: string) => name === "norm" || name === "magnitude";

const isVariableArg = (arg: MessagePathModifierArg) =>
  typeof arg === "object" && "variableName" in arg;

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value != undefined && !isArrayLike(value);
}

/** What `modifier` does to one number, if it is a function of numbers alone like `.@abs` */
export function numberFunction({
  name,
  args,
}: MessagePathModifier): ((x: number) => number) | undefined {
  const numbers = args.filter((arg) => typeof arg === "number");
  if (numbers.length < args.length) {
    return undefined;
  }
  const arithmetic = own(ARITHMETIC, name)?.fn;
  if (arithmetic && (args.length > 0 || name === "round")) {
    return (x) => arithmetic(x, numbers);
  }
  if ((name === "min" || name === "max") && numbers.length > 0) {
    const limit = name === "min" ? Math.min(...numbers) : Math.max(...numbers);
    return name === "min" ? (x) => Math.min(x, limit) : (x) => Math.max(x, limit);
  }
  return args.length === 0 ? own(SCALAR, name)?.fn : undefined;
}

/** How `.@sum(left, right)` combines fields and numbers of an object, if `modifier` does so */
export function fieldsFunction({
  name,
  args,
}: MessagePathModifier): ((values: ArrayLike<number>) => number | undefined) | undefined {
  return args.length === 0
    ? undefined
    : isNorm(name)
      ? (values) => Math.sqrt(sumOfSquares(values))
      : own(REDUCERS, name)?.fn;
}

/** Apply `fn` to a number, or to each element of a numeric array. */
function mapNumeric(value: unknown, fn: (x: number) => number): number | number[] | undefined {
  const num = toNumber(value);
  if (num != undefined) {
    return fn(num);
  }
  if (isArrayLike(value)) {
    return Array.from(value, (x) => fn(toNumber(x) ?? NaN));
  }
  return undefined;
}

function numericArray(value: unknown): ArrayLike<number> | undefined {
  if (value instanceof Float64Array || value instanceof Float32Array) {
    return value;
  }
  return isArrayLike(value) ? Array.from(value, (x) => toNumber(x) ?? NaN) : undefined;
}

function fields(value: unknown, names: string[]): number[] | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const result: number[] = [];
  for (const name of names) {
    const num = toNumber(value[name]);
    if (num == undefined) {
      return undefined;
    }
    result.push(num);
  }
  return result;
}

function resolveArg(
  value: unknown,
  arg: MessagePathModifierArg,
  resolveTopicArg: ResolveTopicArg | undefined,
): number | undefined {
  if (typeof arg === "number") {
    return arg;
  }
  if ("variableName" in arg || "text" in arg) {
    // Variables must be filled in before evaluation
    return undefined;
  }
  if (isTopicArg(arg)) {
    return resolveTopicArg?.(arg);
  }
  let current = value;
  for (const name of arg) {
    if (!isObject(current)) {
      return undefined;
    }
    current = current[name];
  }
  return toNumber(current);
}

/**
 * Convert a quaternion to roll/pitch/yaw in radians. `rpy` uses intrinsic XYZ, `ypr` ZYX and
 * `yrp` ZXY rotations. At gimbal lock the last axis is reported as 0.
 */
function quaternionToEuler([qx, qy, qz, qw]: number[], order: EulerOrder): Obj | undefined {
  const length = Math.hypot(qx!, qy!, qz!, qw!);
  if (length === 0) {
    return undefined;
  }
  const [x, y, z, w] = [qx! / length, qy! / length, qz! / length, qw! / length];
  // Rotation matrix elements
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  const clampedAsin = (v: number) => Math.asin(Math.min(1, Math.max(-1, v)));
  const LOCK = 0.9999999;
  switch (order) {
    case "rpy": {
      const pitch = clampedAsin(r02);
      return Math.abs(r02) < LOCK
        ? { roll: Math.atan2(-r12, r22), pitch, yaw: Math.atan2(-r01, r00) }
        : { roll: Math.atan2(r21, r11), pitch, yaw: 0 };
    }
    case "ypr": {
      const pitch = clampedAsin(-r20);
      return Math.abs(r20) < LOCK
        ? { roll: Math.atan2(r21, r22), pitch, yaw: Math.atan2(r10, r00) }
        : { roll: 0, pitch, yaw: Math.atan2(-r01, r11) };
    }
    case "yrp": {
      const roll = clampedAsin(r21);
      return Math.abs(r21) < LOCK
        ? { roll, pitch: Math.atan2(-r20, r22), yaw: Math.atan2(-r01, r11) }
        : { roll, pitch: 0, yaw: Math.atan2(r10, r00) };
    }
  }
}

/** Inverse of `ypr`: roll/pitch/yaw in radians (intrinsic ZYX) to a quaternion. */
function yprToQuaternion([roll, pitch, yaw]: number[]): Obj {
  const [c1, s1] = [Math.cos(roll! / 2), Math.sin(roll! / 2)];
  const [c2, s2] = [Math.cos(pitch! / 2), Math.sin(pitch! / 2)];
  const [c3, s3] = [Math.cos(yaw! / 2), Math.sin(yaw! / 2)];
  return {
    x: s1 * c2 * c3 - c1 * s2 * s3,
    y: c1 * s2 * c3 + s1 * c2 * s3,
    z: c1 * c2 * s3 - s1 * s2 * c3,
    w: c1 * c2 * c3 + s1 * s2 * s3,
  };
}

function norm(value: unknown): number | undefined {
  const values = numericArray(value) ?? fields(value, ["x", "y", "z"]) ?? fields(value, ["x", "y"]);
  return values && Math.sqrt(sumOfSquares(values));
}

/**
 * Apply a per-message modifier to a value. Returns undefined when the modifier does not apply to
 * the value, or an argument has no value (e.g. another topic without a message yet), so the item
 * is dropped.
 */
export function applyModifier(
  value: unknown,
  modifier: MessagePathModifier,
  resolveTopicArg?: ResolveTopicArg,
  receiveTime?: ReceiveTime,
): unknown {
  const { name } = modifier;
  if (name === IN_FRAME) {
    const transform = modifierTarget(modifier)?.ofValue(value);
    return transform && valueInFrame(value, transform);
  }
  const args: number[] = [];
  for (const arg of modifier.args) {
    const resolved = resolveArg(value, arg, resolveTopicArg);
    if (resolved == undefined) {
      return undefined;
    }
    args.push(resolved);
  }

  if (name === MAX_AGE) {
    // Applied where the other topics' values are looked up
    return args.length === 1 ? value : undefined;
  }
  if (name === DELAY) {
    const delay = receiveTime && args.length === 0 ? messageDelay(value, receiveTime) : undefined;
    return delay?.kind === "delay" ? delay.seconds : undefined;
  }
  const scalarFn = own(SCALAR, name)?.fn;
  if (scalarFn && args.length === 0) {
    return mapNumeric(value, scalarFn);
  }
  const arithmeticFn = own(ARITHMETIC, name)?.fn;
  if (arithmeticFn && (args.length > 0 || name === "round")) {
    return mapNumeric(value, (x) => arithmeticFn(x, args));
  }
  const reducer = fieldsFunction(modifier) ?? own(REDUCERS, name)?.fn;
  if (reducer) {
    if (args.length === 0) {
      // `/topic.values.@max`: reduce an array within the message
      const values = numericArray(value);
      return values && reducer(values);
    }
    if ((name === "min" || name === "max") && !isObject(value)) {
      // `/topic.value.@max(0)`: clamp element-wise
      return mapNumeric(value, (x) => reducer([x, ...args]) ?? NaN);
    }
    // `/topic.@sum(left, right)`: reduce fields of an object
    return isObject(value) ? reducer(args) : undefined;
  }

  return own(STRUCTURAL, name)?.fn(value);
}
