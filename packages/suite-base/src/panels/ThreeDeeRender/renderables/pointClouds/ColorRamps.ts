// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  clamp,
  float,
  floor,
  int,
  ivec2,
  select,
  texture,
  textureLoad,
  uint,
  uintBitsToFloat,
  uniform,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import type { ColorModeSettings } from "../../settingsNodes/colorMode";
import { getColorConverter, typicalRange, writeColor } from "../colorMode";
import type { PointColorEncoding } from "./RasterPoints";
import { convertPointColorEncoding } from "./cameraColor";

type Uint = THREE.Node<"uint">;
const floatOf = (bits: Uint) => uintBitsToFloat(bits) as unknown as THREE.Node<"float">;

// Large enough that neighboring entries differ by at most one 8-bit step
const RAMP_COLORS = 4096;
/** Past the colors, the one of NaN */
const NAN_COLOR = RAMP_COLORS;
const ROW_COLORS = RAMP_COLORS + 1;
const ROWS_WIDTH = 256;

/** The values of a scan's points, as far as an automatic color range depends on them */
export type ValueRange = {
  min: number;
  max: number;
  /** Without the few lowest and highest ones, for intensities */
  typical?: readonly [min: number, max: number];
};

/** Colors for values from a low to a high end */
export type ColorRamp = {
  /** RGBA8 words from the lowest to the highest value, then the color of NaN */
  colors: Uint32Array;
  /** Ends that are set; others follow the values */
  min?: number;
  max?: number;
};

type RampSettings = ColorModeSettings & { minValue?: number; maxValue?: number };

/** By settings, so that layers with different ones don't compute theirs every frame */
const colorsByKey = new Map<string, Uint32Array>();
const MAX_CACHED_COLORS = 32;

/** Undefined if the settings don't color points by a value */
export function createColorRamp(settings: RampSettings): ColorRamp | undefined {
  const { colorMode, colorMap, gradient, explicitAlpha, minValue: min, maxValue: max } = settings;
  if (colorMode !== "colormap" && colorMode !== "gradient") {
    return undefined;
  }
  const key = JSON.stringify([colorMode, colorMap, gradient, explicitAlpha])!;
  let words = colorsByKey.get(key);
  if (!words) {
    const converter = getColorConverter({ ...settings, colorMode }, 0, 1);
    const colors = new Uint8Array(ROW_COLORS * 4);
    const color = { r: 0, g: 0, b: 0, a: 0 };
    for (let i = 0; i < ROW_COLORS; i++) {
      converter(color, i === NAN_COLOR ? NaN : i / (RAMP_COLORS - 1));
      writeColor(colors, i, color.r, color.g, color.b, color.a);
    }
    words = new Uint32Array(colors.buffer);
    if (colorsByKey.size >= MAX_CACHED_COLORS) {
      colorsByKey.clear();
    }
    colorsByKey.set(key, words);
  }
  return { colors: words, min, max };
}

/** Only finite values count, so one NaN or ±Infinity can't give every point the same color */
export function valueRangeOf(
  values: Float32Array | Float64Array,
  { isIntensity }: { isIntensity: boolean },
): ValueRange {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (Number.isFinite(value)) {
      if (value < min) {
        min = value;
      }
      if (value > max) {
        max = value;
      }
    }
  }
  return { min, max, typical: isIntensity ? typicalRange(values) : undefined };
}

/** The range that holds all of `ranges` */
export function joinRanges(ranges: Iterable<ValueRange>): ValueRange {
  let min = Infinity;
  let max = -Infinity;
  let low = Infinity;
  let high = -Infinity;
  let hasTypical = false;
  for (const range of ranges) {
    const [from, to] = range.typical ?? [range.min, range.max];
    hasTypical ||= range.typical != undefined;
    min = Math.min(min, range.min);
    max = Math.max(max, range.max);
    low = Math.min(low, from);
    high = Math.max(high, to);
  }
  return { min, max, typical: hasTypical ? [low, high] : undefined };
}

/** The value of the first color, and how many colors a value is apart from the next */
function scaleOf(ramp: ColorRamp, range: ValueRange): { min: number; scale: number } {
  // With one end set, the typical range could lie on the wrong side of it
  const isAutomatic = ramp.min == undefined && ramp.max == undefined;
  const [low, high] = (isAutomatic ? range.typical : undefined) ?? [range.min, range.max];
  const min = ramp.min ?? low;
  const max = ramp.max ?? high;
  return { min, scale: (RAMP_COLORS - 1) / Math.max(max - min, Number.EPSILON) };
}

/** Writes the RGBA8 word of each value. `out` can share its memory with float32 values. */
export function writeRampColors(
  values: Float32Array | Float64Array,
  ramp: ColorRamp,
  range: ValueRange,
  out: Uint32Array,
): void {
  const { colors } = ramp;
  const { min, scale } = scaleOf(ramp, range);
  for (let i = 0; i < out.length; i++) {
    const index = Math.round((values[i]! - min) * scale);
    if (index >= 0 && index < RAMP_COLORS) {
      out[i] = colors[index]!;
    } else if (index < 0) {
      out[i] = colors[0]!;
    } else {
      out[i] = colors[Number.isNaN(index) ? NAN_COLOR : RAMP_COLORS - 1]!;
    }
  }
}

/** What the word of each point of a scan is */
export const PointWords = {
  /** RGBA8 */
  Color: 0,
  /** A float32 value, colored by the current ramp */
  Value: 1,
  /** A float32 value, colored by the ramp before the last change of what is colored by */
  OldValue: 2,
} as const;
export type PointWords = (typeof PointWords)[keyof typeof PointWords];

/**
 * Colors points on the GPU by a value each. So another color map or range reaches any number of
 * points at once. Points in scan slots say per slot whether they have values or finished colors.
 */
export class ColorRamps {
  /** A row of colors for each kind of value */
  readonly #colors = new THREE.DataTexture(new Uint8Array(ROW_COLORS * 2 * 4), ROW_COLORS, 2);
  readonly #words: THREE.DataTexture | undefined;
  /** Without slots, the same for all points */
  readonly #allWords = uniform(PointWords.Color as number, "uint");
  /** First value and scale for each kind of value */
  readonly #scales = [uniform(new THREE.Vector2()), uniform(new THREE.Vector2())] as const;
  readonly #ramps: [ColorRamp | undefined, ColorRamp | undefined] = [undefined, undefined];
  readonly #ranges: ValueRange[] = [joinRanges([]), joinRanges([])];
  #canHide = false;
  #version = 0;

  public constructor(slots?: number) {
    this.#colors.needsUpdate = true;
    if (slots != undefined) {
      const height = Math.ceil(slots / ROWS_WIDTH);
      const words = new Uint8Array(ROWS_WIDTH * height);
      this.#words = new THREE.DataTexture(words, ROWS_WIDTH, height, THREE.RedFormat);
      this.#words.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.#colors.dispose();
    this.#words?.dispose();
  }

  /** Bumped when other points can be invisible */
  public version(): number {
    return this.#version;
  }

  public wordsOf(slot?: number): PointWords {
    const data = this.#words?.image.data as Uint8Array | undefined;
    return (data && slot != undefined ? data[slot] : this.#allWords.value) as PointWords;
  }

  /** Sets what the points of `slot` have, or all points without slots */
  public setWords(words: PointWords, slot?: number): void {
    if (!this.#words || slot == undefined) {
      this.#allWords.value = words;
      return;
    }
    const data = this.#words.image.data as Uint8Array;
    if (data[slot] !== words) {
      data[slot] = words;
      this.#words.needsUpdate = true;
      this.#version++;
    }
  }

  /** Returns whether it colors values differently now */
  public setRamp(ramp: ColorRamp, range: ValueRange): boolean {
    let isNew = ramp.colors !== this.#ramps[0]?.colors;
    if (isNew) {
      this.#writeColors(0, ramp.colors);
    }
    this.#ramps[0] = ramp;
    this.#ranges[0] = range;
    const { min, scale } = scaleOf(ramp, range);
    const uniformScale = this.#scales[0].value;
    if (uniformScale.x !== min || uniformScale.y !== scale) {
      uniformScale.set(min, scale);
      isNew = true;
      if (this.#canHide) {
        this.#version++;
      }
    }
    return isNew;
  }

  /** Points that still have the values of the current ramp are `OldValue`s from now on */
  public keepRamp(encoding: PointColorEncoding): void {
    const ramp = this.#ramps[0];
    if (ramp) {
      const colors = ramp.colors.slice();
      if (encoding !== "linear") {
        convertPointColorEncoding(new Uint8Array(colors.buffer), encoding);
      }
      this.#writeColors(1, colors);
      this.#ramps[1] = { ...ramp, colors };
      this.#ranges[1] = this.#ranges[0]!;
      this.#scales[1].value.copy(this.#scales[0].value);
    }
  }

  /** The colors of `OldValue`s get another encoding */
  public convertOld(encoding: PointColorEncoding): void {
    const ramp = this.#ramps[1];
    if (ramp) {
      const colors = ramp.colors.slice();
      convertPointColorEncoding(new Uint8Array(colors.buffer), encoding);
      this.#ramps[1] = { ...ramp, colors };
      this.#writeColors(1, colors);
    }
  }

  #writeColors(row: number, colors: Uint32Array): void {
    const data = this.#colors.image.data as Uint8Array;
    data.set(
      new Uint8Array(colors.buffer, colors.byteOffset, colors.byteLength),
      row * ROW_COLORS * 4,
    );
    this.#colors.needsUpdate = true;
    this.#canHide = false;
    for (let i = 3; i < data.length; i += 4) {
      this.#canHide ||= data[i] === 0;
    }
    this.#version++;
  }

  /** The RGBA8 colors that points with these words are drawn in: `bytes` itself or a copy */
  public colorsOf(bytes: Uint8Array, words: PointWords): Uint8Array {
    const row = words - 1;
    const ramp = this.#ramps[row];
    if (!ramp) {
      return bytes;
    }
    const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const colors = new Uint32Array(values.length);
    writeRampColors(values, ramp, this.#ranges[row]!, colors);
    return new Uint8Array(colors.buffer);
  }

  /** In a shader: the RGBA8 color of a point with this word, in this slot */
  public colorNode(word: Uint, slot: Uint | undefined): Uint {
    const words =
      this.#words && slot
        ? uint(
            vec4(
              textureLoad(
                texture(this.#words),
                ivec2(int(slot.bitAnd(ROWS_WIDTH - 1)), int(slot.div(ROWS_WIDTH))),
              ),
            )
              .x.mul(255)
              .add(0.5),
          ).toVar()
        : uint(this.#allWords);
    const isOld = words.equal(PointWords.OldValue);
    const scale = select(isOld, this.#scales[1], this.#scales[0]);
    const position = floatOf(word).sub(scale.x).mul(scale.y).add(0.5);
    // By the bits, because a shader may ignore that there are NaN and Infinity
    const magnitude = word.bitAnd(0x7fffffff);
    const infinity = 0x7f800000;
    const end = select(word.shiftRight(31).equal(1), uint(0), uint(RAMP_COLORS - 1));
    const index = select(
      magnitude.lessThan(infinity),
      uint(clamp(floor(position), 0, RAMP_COLORS - 1)),
      select(magnitude.equal(infinity), end, uint(NAN_COLOR)),
    );
    const row = select(isOld, uint(1), uint(0));
    const color = vec4(textureLoad(texture(this.#colors), ivec2(int(index), int(row)))).toVar();
    const byte = (channel: THREE.Node<"float">) => uint(float(channel).mul(255).add(0.5));
    const packed = byte(color.x)
      .bitOr(byte(color.y).shiftLeft(8))
      .bitOr(byte(color.z).shiftLeft(16))
      .bitOr(byte(color.w).shiftLeft(24));
    return select(words.equal(PointWords.Color), word, packed);
  }
}
