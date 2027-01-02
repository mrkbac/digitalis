// SPDX-License-Identifier: MPL-2.0

import {
  abs,
  bool,
  float,
  floatBitsToUint,
  log,
  log2,
  max,
  min,
  select,
  sqrt,
  uint,
  uintBitsToFloat,
} from "three/tsl";
import type * as THREE from "three/webgpu";

import {
  callAsPath,
  comparisonInFrame,
  expressionNodes,
  fieldComparison,
  fieldsFunction,
  comparisonsTruth,
  isBareField,
  isCondition,
  isReducer,
  pointPath,
  filterRange,
  numberFunction,
  needsBoth,
  onlyModifiers,
  opposite,
  type MessagePathBinaryOperator,
  type MessagePathExpression,
  type MessagePathFilter,
  type MessagePathModifier,
  type FilterRange,
  type OperatorType,
  type Wanted,
  type PointWordType,
} from "@digitalis/message-path";

// Translates what a message path does with one point into shader code: the value of a field after
// its functions, and filters of such values. Whatever a shader can't do like the CPU has no
// translation, and the caller stays on the CPU.
//
// Shaders may assume that numbers are never NaN or infinite, so neither can be compared as floats.
// Fields are therefore compared by their bits, which is exact, and values know if they are NaN.

type Uint = THREE.Node<"uint">;
type Float = THREE.Node<"float">;
type Bool = THREE.Node<"bool">;

/** The types of the fields a shader can read. Others exist but only the CPU can read them. */
export type ShaderFields = ReadonlyMap<string, PointWordType | undefined>;

/** Reads a field of the point: the bits of its `PointWordType` */
export type ReadField = (name: string) => Uint;
/** The value of parameter `index` */
export type ReadParam = (index: number) => Uint;
/**
 * The factors of x, y and z, and what is added, for `axis` of the point in the frame number
 * `frame` of the shader's `frames`
 */
export type ReadFrame = (frame: number, axis: number) => THREE.Node<"vec4">;

/** Shader code with its numbers left out, so that other numbers don't need another shader */
export type ShaderCode<T> = {
  /** The same for the same code */
  key: string;
  /** The fields it reads */
  fields: readonly string[];
  types: ShaderFields;
  /** Bits of the numbers to run it with */
  params: readonly number[];
  /** Other frames that it needs the points in, by their name, which is not part of the code */
  frames: readonly string[];
  /** What it reads of these */
  frameAxes: readonly { frame: number; axis: number }[];
  build: (read: ReadField, param: ReadParam, frame: ReadFrame) => T;
};

/** Whether a point matches a filter */
export type FilterShader = ShaderCode<Bool>;

/** A number that may be missing. Infinite ones count as the largest number. */
type ShaderNumber = { value: Float; isNaN: Bool };

const MAX_FLOAT = 3.4028234663852886e38;
/** Squares of larger numbers don't fit */
const MAX_SQUARED = 1e18;

const scratch = new DataView(new ArrayBuffer(4));
function floatBits(x: number): number {
  scratch.setFloat32(0, x);
  return scratch.getUint32(0);
}

/** Bits of floats, reordered to compare like the floats: -0 is just below 0, NaNs are outside */
function orderBits(bits: number): number {
  return (bits >>> 31 === 1 ? ~bits : bits | 0x80000000) >>> 0;
}
function orderBitsNode(bits: Uint): Uint {
  return select(bits.shiftRight(31).equal(1), bits.bitNot(), bits.bitOr(0x80000000));
}

const isNaNBits = (bits: Uint): Bool => bits.bitAnd(0x7fffffff).greaterThan(0x7f800000);

/** Bounds, both inclusive, of numbers a word can hold, in the order `orderOf` gives them */
type WordRange = { lo: number; hi: number };
const NOTHING: WordRange = { lo: 1, hi: 0 };

/** The words of `type` from `lo` to `hi`: no number of the type is on the other side of it */
export function wordRange(type: PointWordType, lo: number, hi: number): WordRange {
  if (Number.isNaN(lo) || Number.isNaN(hi)) {
    return NOTHING;
  }
  if (type === "f32") {
    const up = Math.fround(lo);
    const down = Math.fround(hi);
    // Rounded to the nearest float, which can be outside. Both zeros are the same number.
    const first = orderBits(floatBits(up === 0 && lo <= 0 ? -0 : up)) + (up < lo ? 1 : 0);
    const last = orderBits(floatBits(down === 0 && hi >= 0 ? 0 : down)) - (down > hi ? 1 : 0);
    return first <= last ? { lo: first, hi: last } : NOTHING;
  }
  const lowest = type === "i32" ? -(2 ** 31) : 0;
  const first = Math.max(Math.ceil(lo) - lowest, 0);
  const last = Math.min(Math.floor(hi) - lowest, 2 ** 32 - 1);
  return first <= last ? { lo: first, hi: last } : NOTHING;
}

/**
 * How many floats a calculated value can be off. Within that it counts as equal, e.g. what
 * `@mul(0.1)` gives for 21 and 2.1.
 */
const TOLERANCE = 8;

/** The range of calculated values for `value operator bound` */
export function calculatedRange({ operator, value }: MessagePathFilter): WordRange {
  const bound = Math.fround(Number(value));
  if (Number.isNaN(bound)) {
    return NOTHING;
  }
  const at = orderBits(floatBits(Math.max(-MAX_FLOAT, Math.min(MAX_FLOAT, bound))));
  const lowest = orderBits(floatBits(-Infinity));
  const highest = orderBits(floatBits(Infinity));
  const below = Math.max(lowest, at - TOLERANCE);
  const above = Math.min(highest, at + TOLERANCE);
  switch (operator) {
    case "==":
    case "!=":
      return { lo: below, hi: above };
    case ">=":
      return { lo: below, hi: highest };
    case "<=":
      return { lo: lowest, hi: above };
    case ">":
      return { lo: above + 1, hi: highest };
    case "<":
      return { lo: lowest, hi: below - 1 };
    case undefined:
      return NOTHING;
  }
}

class Writer {
  public readonly fields: string[] = [];
  public readonly params: number[] = [];
  public readonly frames: string[] = [];
  public readonly frameAxes: { frame: number; axis: number }[] = [];
  readonly #types: ShaderFields;

  public constructor(types: ShaderFields) {
    this.#types = types;
  }

  /** The type of field `name` in the shader, which now reads it */
  public field(name: string): PointWordType | undefined {
    const type = this.#types.get(name);
    if (type != undefined && !this.fields.includes(name)) {
      this.fields.push(name);
    }
    return type;
  }

  /** The number of a frame, of which the shader now reads `axis` */
  public frame(name: string, axis: number): number {
    let frame = this.frames.indexOf(name);
    if (frame < 0) {
      frame = this.frames.push(name) - 1;
    }
    this.frameAxes.push({ frame, axis });
    return frame;
  }

  public param(bits: number): number {
    return this.params.push(bits) - 1;
  }

  public floatParam(x: number): (param: ReadParam) => Float {
    const index = this.param(floatBits(x));
    return (param) => toFloat(param(index));
  }

  public has(name: string): boolean {
    return this.#types.has(name);
  }
}

type Part<T> = { key: string; build: ShaderCode<T>["build"] };

const NO = () => bool(false) as unknown as Bool;
const toFloat = (bits: Uint): Float => uintBitsToFloat(bits) as unknown as Float;
const toBits = (value: Float): Uint => floatBitsToUint(value) as unknown as Uint;

/** Integers of 32 bits don't fit a float, so only the CPU calculates with them */
function numberOfField(writer: Writer, name: string): Part<ShaderNumber> | undefined {
  if (writer.field(name) !== "f32") {
    return undefined;
  }
  return {
    key: name,
    build: (read) => {
      const bits = read(name).toVar();
      const isInfinite = bits.bitAnd(0x7fffffff).equal(0x7f800000);
      const largest = bits.bitOr(0x7f7fffff).bitAnd(0xff7fffff);
      return { value: toFloat(select(isInfinite, largest, bits)).toVar(), isNaN: isNaNBits(bits) };
    },
  };
}

const AXES = ["x", "y", "z"];

/** One coordinate of the point in another frame */
function numberInFrame(
  writer: Writer,
  frameName: string,
  name: string,
): Part<ShaderNumber> | undefined {
  const axis = AXES.indexOf(name);
  // A cloud without z is flat
  const position = AXES.map((each) =>
    each === "z" && !writer.has(each) ? undefined : numberOfField(writer, each),
  );
  if (axis < 0 || !position[0] || !position[1] || (writer.has("z") && !position[2])) {
    return undefined;
  }
  const frame = writer.frame(frameName, axis);
  return {
    key: `@in#${frame}.${name}`,
    build: (read, param, readFrame) => {
      const row = readFrame(frame, axis).toVar();
      const factors = [row.x, row.y, row.z];
      let value = row.w as Float;
      let isNaN = NO();
      for (const [i, part] of position.entries()) {
        if (part) {
          const number = part.build(read, param, readFrame);
          value = value.add(number.value.mul(factors[i]!));
          isNaN = isNaN.or(number.isNaN);
        }
      }
      return { value: value.toVar(), isNaN };
    },
  };
}

type NumberCode = (x: Float) => Float | { value: Float; isNaN: Bool };

/** Functions without arguments. Not here: ones a shader only gets right to a few digits. */
const SCALARS: Record<string, NumberCode | undefined> = {
  abs: (x) => x.abs(),
  negative: (x) => x.negate(),
  sign: (x) => x.sign(),
  ceil: (x) => x.ceil(),
  floor: (x) => x.floor(),
  trunc: (x) => x.trunc(),
  sqrt: (x) => ({ value: sqrt(max(x, 0)), isNaN: x.lessThan(0) }),
  log: (x) => logarithm(x, (v) => log(v)),
  log2: (x) => logarithm(x, (v) => log2(v)),
  log10: (x) => logarithm(x, (v) => (log(v) as Float).mul(Math.LOG10E)),
  degrees: (x) => x.mul(180 / Math.PI),
  rad2deg: (x) => x.mul(180 / Math.PI),
  radians: (x) => x.mul(Math.PI / 180),
  deg2rad: (x) => x.mul(Math.PI / 180),
};

/** Halves go up, as in JS. Adding 0.5 first could round. */
function roundUp(x: Float): Float {
  const down = x.floor().toVar();
  return select(x.sub(down).greaterThanEqual(0.5), down.add(1), down);
}

function logarithm(x: Float, fn: (x: Float) => Float): { value: Float; isNaN: Bool } {
  const smallest = 1.1754943508222875e-38;
  const value = select(x.equal(0), float(-MAX_FLOAT), fn(max(x, smallest)));
  return { value, isNaN: x.lessThan(0) };
}

/** These jump, so a number that is slightly off can give something else entirely */
const JUMPS = new Set(["sign", "ceil", "floor", "trunc", "round", "sqrt", "log", "log2", "log10"]);
const EXACT = new Set(["abs", "negative", "sign", "ceil", "floor", "trunc", "round"]);

/** Whether floats give the same as the doubles of the CPU, for numbers that fit a float */
function isExact({ name, args }: MessagePathModifier): boolean {
  const numbers = args.filter((arg) => typeof arg === "number");
  if (name === "min" || name === "max") {
    return numbers.every((x) => Math.fround(x) === x);
  }
  const factor = numbers.reduce((product, x) => product * x, 1);
  return EXACT.has(name) || ((name === "mul" || name === "div") && isPowerOfTwo(factor));
}

const isPowerOfTwo = (x: number) => Number.isInteger(Math.log2(x)) && 2 ** Math.log2(x) === x;

/** Whether each function that jumps gets exactly the number it gets on the CPU */
function jumpsExactly(modifiers: readonly MessagePathModifier[]): boolean {
  const firstRounded = modifiers.findIndex((modifier) => !isExact(modifier));
  return firstRounded < 0 || !modifiers.slice(firstRounded + 1).some(({ name }) => JUMPS.has(name));
}

/** What `modifier` does to one number */
function numberFunctionCode(
  writer: Writer,
  modifier: MessagePathModifier,
): Part<NumberCode> | undefined {
  const { name, args } = modifier;
  if (!numberFunction(modifier)) {
    return undefined;
  }
  const numbers = args as readonly number[];
  if (numbers.length === 0 && name !== "round") {
    const code = Object.hasOwn(SCALARS, name) ? SCALARS[name] : undefined;
    return code && { key: `@${name}`, build: () => code };
  }
  if (numbers.some((x) => !Number.isFinite(Math.fround(x)))) {
    return undefined;
  }
  const oneNumber = (x: number, fn: (x: Float, arg: Float) => Float): Part<NumberCode> => {
    const arg = writer.floatParam(x);
    return { key: `@${name}`, build: (_read, param) => (v) => fn(v, arg(param)) };
  };
  switch (name) {
    // Several arguments are one number, as precise as a double
    case "add":
      return oneNumber(
        numbers.reduce((sum, x) => sum + x, 0),
        (x, arg) => x.add(arg),
      );
    case "sub":
      return oneNumber(
        numbers.reduce((sum, x) => sum + x, 0),
        (x, arg) => x.sub(arg),
      );
    case "mul":
      return oneNumber(
        numbers.reduce((product, x) => product * x, 1),
        (x, arg) => x.mul(arg),
      );
    case "div": {
      const divisor = numbers.reduce((product, x) => product * x, 1);
      return divisor === 0 ? undefined : oneNumber(1 / divisor, (x, arg) => x.mul(arg));
    }
    case "min":
      return oneNumber(Math.min(...numbers), (x, arg) => min(x, arg));
    case "max":
      return oneNumber(Math.max(...numbers), (x, arg) => max(x, arg));
    case "round":
      // Digits need a rounded product, which can end up in the next step
      return (numbers[0] ?? 0) === 0 ? { key: "@round", build: () => roundUp } : undefined;
    default:
      return undefined;
  }
}

const isNorm = ({ name, args }: MessagePathModifier) =>
  (name === "norm" || name === "magnitude") && args.length === 0;

/** What a function of the whole point gives, such as `@norm` or `@max(x, y)` */
function pointFunctionCode(
  writer: Writer,
  modifier: MessagePathModifier,
  frame: string | undefined,
): Part<ShaderNumber> | undefined {
  const { name } = modifier;
  const numberOf = (field: string) =>
    frame != undefined ? numberInFrame(writer, frame, field) : numberOfField(writer, field);
  const inputs: (Part<ShaderNumber> | undefined)[] = [];
  if (isNorm(modifier)) {
    const axes = AXES.filter((axis) => frame != undefined || writer.has(axis));
    if (!axes.includes("x") || !axes.includes("y")) {
      return undefined;
    }
    inputs.push(...axes.map(numberOf));
  } else if (fieldsFunction(modifier)) {
    for (const arg of modifier.args) {
      if (typeof arg === "number") {
        const value = writer.floatParam(arg);
        inputs.push(
          Number.isFinite(Math.fround(arg))
            ? { key: "#", build: (_read, param) => ({ value: value(param), isNaN: NO() }) }
            : undefined,
        );
      } else {
        inputs.push(
          Array.isArray(arg) && arg.length === 1 ? numberOf(arg[0] as string) : undefined,
        );
      }
    }
  }
  const parts = inputs.filter((input) => input != undefined);
  if (parts.length === 0 || parts.length < inputs.length) {
    return undefined;
  }
  return {
    key: `@${name}(${parts.map(({ key }) => key).join()})`,
    build: (...inputsOf) => {
      const numbers = parts.map(({ build }) => build(...inputsOf));
      const values = numbers.map(({ value }) => value);
      const isNaN = numbers.map((number) => number.isNaN).reduce((a, b) => a.or(b));
      const sum = () => values.reduce((a, b) => a.add(b));
      const length = (scale: number) => {
        const largest = values.map((v) => v.abs() as Float).reduce((a, b) => max(a, b) as Float);
        const squares = values.map((v) => v.mul(v) as Float).reduce((a, b) => a.add(b));
        return select(
          largest.greaterThan(MAX_SQUARED),
          float(MAX_FLOAT),
          sqrt(squares.mul(scale)) as Float,
        );
      };
      const combine: Record<string, () => Float> = {
        sum,
        mean: () => sum().div(values.length),
        product: () => values.reduce((a, b) => a.mul(b)),
        min: () => values.reduce((a, b) => min(a, b) as Float),
        max: () => values.reduce((a, b) => max(a, b) as Float),
        rms: () => length(1 / values.length),
        norm: () => length(1),
        magnitude: () => length(1),
      };
      return { value: combine[name]!().toVar(), isNaN };
    },
  };
}

function numberCode(
  writer: Writer,
  path: readonly string[],
  modifiers: readonly MessagePathModifier[],
  /** Not the cloud's own */
  frame?: string,
): Part<ShaderNumber> | undefined {
  const isRounded = frame != undefined && modifiers.some(({ name }) => JUMPS.has(name));
  if (isRounded || !jumpsExactly(modifiers)) {
    return undefined;
  }
  const [first, ...rest] = modifiers;
  const isPoint = path.length === 0;
  const start =
    path.length === 1
      ? frame != undefined
        ? numberInFrame(writer, frame, path[0]!)
        : numberOfField(writer, path[0]!)
      : isPoint && first
        ? pointFunctionCode(writer, first, frame)
        : undefined;
  if (!start) {
    return undefined;
  }
  const functions = (isPoint ? rest : modifiers).map((each) => numberFunctionCode(writer, each));
  const known = functions.filter((fn) => fn != undefined);
  if (known.length < functions.length) {
    return undefined;
  }
  return {
    key: [start, ...known].map(({ key }) => key).join("."),
    build: (...inputs) => {
      let { value, isNaN } = start.build(...inputs);
      for (const { build } of known) {
        const result = build(...inputs)(value);
        value = ("isNaN" in result ? result.value : result).toVar();
        isNaN = "isNaN" in result ? isNaN.or(result.isNaN) : isNaN;
      }
      return { value, isNaN };
    },
  };
}

/** Whether `order` is in a range that is a parameter */
function rangeCode(
  writer: Writer,
  { lo, hi, isInverted }: WordRange & { isInverted: boolean },
): (order: Uint, param: ReadParam) => Bool {
  const [first, last, inverted] = [lo, hi, Number(isInverted)].map((x) => writer.param(x));
  return (order, param) => {
    const isInside = order.greaterThanEqual(param(first!)).and(order.lessThanEqual(param(last!)));
    return select(isInside, uint(1), uint(0)).notEqual(param(inverted!));
  };
}

function orderOf(type: PointWordType, bits: Uint): Uint {
  return type === "f32" ? orderBitsNode(bits) : type === "i32" ? bits.bitXor(0x80000000) : bits;
}

/** Whether a field is in a range: exact, by its bits */
function fieldRangeCode(
  writer: Writer,
  name: string,
  { lo, hi, isInverted }: FilterRange,
): Part<Bool> | undefined {
  const type = writer.field(name);
  if (type == undefined) {
    return undefined;
  }
  const inRange = rangeCode(writer, { ...wordRange(type, lo, hi), isInverted });
  return { key: name, build: (read, param) => inRange(orderOf(type, read(name).toVar()), param) };
}

/** A value on its own: neither 0 nor NaN */
function truthCode(
  writer: Writer,
  { path, modifiers }: MessagePathFilter,
  wanted: Wanted,
): Part<Bool> | undefined {
  // Also not in another frame, where a number is hardly ever exactly 0
  if (path.length !== 1 || modifiers) {
    return undefined;
  }
  if (!writer.has(path[0]!)) {
    return { key: "no", build: NO };
  }
  const isNotZero = fieldRangeCode(writer, path[0]!, { lo: 0, hi: 0, isInverted: true });
  const isNumber = fieldRangeCode(writer, path[0]!, {
    lo: -Infinity,
    hi: Infinity,
    isInverted: false,
  });
  const isSet = isNotZero &&
    isNumber && {
      key: `set ${isNumber.key}`,
      build: (...inputs: Inputs) => isNotZero.build(...inputs).and(isNumber.build(...inputs)),
    };
  return wantedCode(isSet, wanted);
}

type Inputs = Parameters<Part<Bool>["build"]>;

/** Operators that floats get right to the last digits. Not here: `%`, which jumps. */
const OPERATORS: Partial<Record<MessagePathBinaryOperator, (a: Float, b: Float) => Float>> = {
  "+": (a, b) => a.add(b),
  "-": (a, b) => a.sub(b),
  "*": (a, b) => a.mul(b),
};

/** A number that a shader knows before it runs; undefined if it is another for each point */
function constantOf(node: MessagePathExpression): number | undefined {
  switch (node.kind) {
    case "literal":
      return typeof node.value === "number" || typeof node.value === "bigint"
        ? Number(node.value)
        : undefined;
    case "unary": {
      const value = node.op === "not" ? undefined : constantOf(node.operand);
      return value != undefined && node.op === "-" ? -value : value;
    }
    case "modified":
      return node.modifiers.length === 0 ? constantOf(node.expression) : undefined;
    case "path":
    case "binary":
    case "variable":
    case "call":
    case "array":
      return undefined;
  }
}

/** What an expression like `x * 2 - y` gives for a point */
function expressionNumberCode(
  writer: Writer,
  node: MessagePathExpression,
): Part<ShaderNumber> | undefined {
  const constant = constantOf(node);
  if (constant != undefined) {
    if (!Number.isFinite(Math.fround(constant))) {
      return undefined;
    }
    const value = writer.floatParam(constant);
    return { key: "#", build: (_read, param) => ({ value: value(param), isNaN: NO() }) };
  }
  switch (node.kind) {
    case "path": {
      const read = pointPath(node);
      if (!read || read.part) {
        return undefined; // of other points
      }
      const inFrame = comparisonInFrame(read.comparison);
      const { path, modifiers: steps = [] } = inFrame?.comparison ?? read.comparison;
      const modifiers = onlyModifiers(steps);
      return modifiers && numberCode(writer, path, modifiers, inFrame?.frame);
    }
    case "unary": {
      const operand = node.op === "not" ? undefined : expressionNumberCode(writer, node.operand);
      return node.op === "-" && operand
        ? {
            key: `-(${operand.key})`,
            build: (...inputs) => {
              const { value, isNaN } = operand.build(...inputs);
              return { value: value.negate(), isNaN };
            },
          }
        : operand;
    }
    case "binary": {
      const divisor = node.op === "/" ? constantOf(node.right) : undefined;
      if (divisor != undefined && divisor !== 0) {
        // Multiplied with what is as precise as a double
        const right = { kind: "literal", value: 1 / divisor } as const;
        return expressionNumberCode(writer, { ...node, op: "*", right });
      }
      if (node.op === "**" && constantOf(node.right) === 2) {
        return combinedCode(writer, node.left, node.left, "**2", (a) => a.mul(a));
      }
      const operator = OPERATORS[node.op];
      return operator && combinedCode(writer, node.left, node.right, node.op, operator);
    }
    case "modified": {
      const modifiers = onlyModifiers(node.modifiers);
      if (!modifiers) {
        return undefined;
      }
      // Numbers of the whole scan, and jumps at numbers that are slightly off, are for the CPU
      if (modifiers.some((modifier) => isReducer(modifier) || JUMPS.has(modifier.name))) {
        return undefined;
      }
      const inner = expressionNumberCode(writer, node.expression);
      const functions = modifiers.map((modifier) => numberFunctionCode(writer, modifier));
      const known = functions.filter((fn) => fn != undefined);
      return inner && known.length === functions.length
        ? {
            key: [`(${inner.key})`, ...known.map(({ key }) => key)].join("."),
            build: (...inputs) => {
              let { value, isNaN } = inner.build(...inputs);
              for (const { build } of known) {
                const result = build(...inputs)(value);
                value = ("isNaN" in result ? result.value : result).toVar();
                isNaN = "isNaN" in result ? isNaN.or(result.isNaN) : isNaN;
              }
              return { value, isNaN };
            },
          }
        : undefined;
    }
    case "call": {
      const path = callAsPath(node);
      return path && expressionNumberCode(writer, path);
    }
    case "literal":
    case "variable":
    case "array":
      return undefined;
  }
}

/** For a difference that only tells which number is larger */
const COMPARED = "<>";

/** Larger numbers leave a float few digits for what they are added to */
const MAX_ADDED = 4096;

/** Whether floats lose digits of the calculated `node` next to `added`, as in `x + 1e8 - 1e8` */
function isLostIn(added: MessagePathExpression, node: MessagePathExpression): boolean {
  const constant = constantOf(added);
  return (
    constant != undefined &&
    Math.abs(constant) > MAX_ADDED &&
    [...expressionNodes(node)].some(({ kind }) => kind === "binary")
  );
}

function combinedCode(
  writer: Writer,
  left: MessagePathExpression,
  right: MessagePathExpression,
  key: string,
  combine: (a: Float, b: Float) => Float,
): Part<ShaderNumber> | undefined {
  if (key !== "*" && (isLostIn(left, right) || isLostIn(right, left))) {
    return undefined;
  }
  const a = expressionNumberCode(writer, left);
  const b = a && expressionNumberCode(writer, right);
  return (
    b && {
      key: `(${a.key} ${key} ${b.key})`,
      build: (...inputs) => {
        const [x, y] = [a.build(...inputs), b.build(...inputs)];
        const value = combine(x.value, y.value).toVar();
        if (key === COMPARED) {
          return { value, isNaN: x.isNaN.or(y.isNaN) }; // infinity is equal to itself
        }
        // Infinity is the largest float here, and only what is NaN gives 0 with it
        const isUndefined = value.equal(0).and(max(abs(x.value), abs(y.value)).equal(MAX_FLOAT));
        return { value, isNaN: x.isNaN.or(y.isNaN).or(isUndefined) };
      },
    }
  );
}

const SWAPPED: Partial<Record<MessagePathBinaryOperator, OperatorType>> = {
  "==": "==",
  "!=": "!=",
  "<": ">",
  "<=": ">=",
  ">": "<",
  ">=": "<=",
};

/** `part` itself, or its opposite if what makes it false is wanted */
function wantedCode(part: Part<Bool> | undefined, wanted: Wanted): Part<Bool> | undefined {
  return part && wanted === "false"
    ? { key: `not(${part.key})`, build: (...inputs) => part.build(...inputs).not() }
    : part;
}

/** `op` between operands that are each for the same `wanted` */
function logicCode(
  op: "and" | "or",
  operands: readonly (Part<Bool> | undefined)[],
  wanted: Wanted,
): Part<Bool> | undefined {
  const parts = operands.filter((operand) => operand != undefined);
  const isBoth = needsBoth(op, wanted);
  return parts.length < operands.length
    ? undefined
    : {
        key: `${isBoth ? "and" : "or"}(${parts.map(({ key }) => key).join()})`,
        build: (...inputs) =>
          parts
            .map(({ build }) => build(...inputs))
            .reduce((a, b) => (isBoth ? a.and(b) : a.or(b))),
      };
}

/** Whether an expression like `x - 1<y` is `wanted` for a point, as in `pointFilterMask` */
function conditionCode(
  writer: Writer,
  node: MessagePathExpression,
  wanted: Wanted,
): Part<Bool> | undefined {
  if (node.kind === "modified" && node.modifiers.length === 0) {
    return conditionCode(writer, node.expression, wanted);
  }
  if (node.kind === "unary" && node.op === "not") {
    return conditionCode(writer, node.operand, opposite(wanted));
  }
  if (node.kind !== "binary" || !isCondition(node)) {
    return undefined; // whether a number is 0
  }
  const { op, left, right } = node;
  if (op === "and" || op === "or") {
    const operands = [left, right].map((each) => conditionCode(writer, each, wanted));
    return logicCode(op, operands, wanted);
  }
  const comparison = fieldComparison(node);
  if (comparison) {
    return filterCode(writer, comparison, wanted);
  }
  return wantedCode(comparisonCode(writer, node), wanted);
}

/** Whether a comparison with something calculated is true for a point */
function comparisonCode(
  writer: Writer,
  { op, left, right }: Extract<MessagePathExpression, { kind: "binary" }>,
): Part<Bool> | undefined {
  const bound = constantOf(right);
  if (bound != undefined) {
    return numberRangeCode(writer, expressionNumberCode(writer, left), op as OperatorType, bound);
  }
  const swapped = constantOf(left);
  if (swapped != undefined) {
    const number = expressionNumberCode(writer, right);
    return numberRangeCode(writer, number, SWAPPED[op]!, swapped);
  }
  // Equal only within the tolerance, like a calculated number and its bound
  return numberRangeCode(
    writer,
    combinedCode(writer, left, right, COMPARED, (a, b) => a.sub(b)),
    op as OperatorType,
    0,
  );
}

/** Whether a calculated number is on the side of `bound` that `operator` says */
function numberRangeCode(
  writer: Writer,
  number: Part<ShaderNumber> | undefined,
  operator: OperatorType,
  bound: number,
): Part<Bool> | undefined {
  if (!number) {
    return undefined;
  }
  const comparison = { type: "filter", path: [], nameLoc: 0, valueLoc: 0, repr: "" } as const;
  const inRange = rangeCode(writer, {
    ...calculatedRange({ ...comparison, operator, value: bound }),
    isInverted: operator === "!=",
  });
  return {
    key: number.key,
    build: (...inputs: Inputs) => {
      const { value, isNaN } = number.build(...inputs);
      const order = select(isNaN, uint(0xffffffff), orderBitsNode(toBits(value).toVar()));
      return inRange(order.toVar(), inputs[1]);
    },
  };
}

function filterCode(
  writer: Writer,
  filter: MessagePathFilter,
  wanted: Wanted = "true",
): Part<Bool> | undefined {
  if (filter.expression) {
    return conditionCode(writer, filter.expression, wanted);
  }
  const { logic } = filter;
  if (logic) {
    const operandsWanted = logic.op === "not" ? opposite(wanted) : wanted;
    const operands = logic.operands.map((operand) => filterCode(writer, operand, operandsWanted));
    return logic.op === "not" ? operands[0] : logicCode(logic.op, operands, wanted);
  }
  if (isBareField(filter)) {
    return truthCode(writer, filter, wanted);
  }
  const inFrame = comparisonInFrame(filter);
  const { path, modifiers: steps = [] } = inFrame?.comparison ?? filter;
  const modifiers = onlyModifiers(steps);
  if (!modifiers) {
    return undefined;
  }
  // The same for every point, as on the CPU
  // eslint-disable-next-line @digitalis/strict-equality
  const isIncomplete = filter.value === undefined || filter.isEnum === true;
  const isKnown = path.length === 1 && (inFrame ? AXES.includes(path[0]!) : writer.has(path[0]!));
  if (isIncomplete || (path.length > 0 && !isKnown)) {
    const matches = comparisonsTruth(filter, {}) === (wanted === "true");
    return { key: matches ? "yes" : "no", build: () => bool(matches) };
  }
  const range = filterRange(filter);
  if (!range) {
    return undefined;
  }
  if (!inFrame && path.length === 1 && modifiers.length === 0) {
    return wantedCode(fieldRangeCode(writer, path[0]!, range), wanted);
  }
  const number = numberCode(writer, path, modifiers, inFrame?.frame);
  if (!number) {
    return undefined;
  }
  return wantedCode(
    numberRangeCode(writer, number, filter.operator!, Number(filter.value)),
    wanted,
  );
}

function codeOf<T>(writer: Writer, part: Part<T> | undefined, types: ShaderFields) {
  if (!part) {
    return undefined;
  }
  const { fields, params, frames, frameAxes } = writer;
  const key = `${part.key} ${fields.map((name) => `${name}:${types.get(name)}`).join()}`;
  return { key, fields, types, params, frames, frameAxes, build: part.build };
}

/**
 * Whether a point matches all `filters`, the same as `pointFiltersMask`; undefined if a shader can't
 * tell. Variables must be filled in.
 */
export function filterShader(
  filters: readonly MessagePathFilter[],
  types: ShaderFields,
): FilterShader | undefined {
  const writer = new Writer(types);
  const [first] = filters;
  const all: MessagePathFilter | undefined =
    first && filters.length > 1
      ? { ...first, path: [], expression: undefined, logic: { op: "and", operands: filters } }
      : first;
  return all && codeOf(writer, filterCode(writer, all), types);
}
