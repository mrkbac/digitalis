// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as THREE from "three";

import { rgbaGradient, rgbaToLinear, SRGBToLinear, stringToRgba } from "../color";
import type { ColorRGBA } from "../ros";
import { COLOR_MAP_POLYNOMIALS } from "./colorMapPolynomials";
import {
  bestColorByField,
  type ColorModeSettings,
  hasSeparateRgbaFields,
  type ColorMap,
} from "../settingsNodes/colorMode";

export type ColorConverter = (output: ColorRGBA, colorValue: number) => void;

const RANGE_SAMPLES = 2048;
// Prime, so that samples don't always hit the same beams of a scan stored column by column
const RANGE_SAMPLE_STEP = 7919;
const rangeSamples = new Float64Array(RANGE_SAMPLES);

/**
 * The range that holds all but the lowest and highest 2 % of the finite values, estimated from a
 * sample. A few very bright reflectors would otherwise squeeze everything else into one color.
 * It starts a little lower, because the first colors of a color map can't be told from a dark
 * background. Undefined when that range is empty.
 */
export function typicalRange(values: ArrayLike<number>): [min: number, max: number] | undefined {
  const all = values.length <= RANGE_SAMPLES;
  const step = values.length % RANGE_SAMPLE_STEP === 0 ? 1 : RANGE_SAMPLE_STEP;
  let count = 0;
  let index = 0;
  for (let i = 0; i < Math.min(values.length, RANGE_SAMPLES); i++) {
    const value = values[all ? i : index]!;
    index = (index + step) % values.length;
    if (Number.isFinite(value)) {
      rangeSamples[count++] = value;
    }
  }
  const sorted = rangeSamples.subarray(0, count).sort();
  const min = sorted[Math.floor((count - 1) * 0.02)];
  const max = sorted[Math.ceil((count - 1) * 0.98)];
  return min != undefined && max != undefined && max > min
    ? [min - 0.07 * (max - min), max]
    : undefined;
}

const tempColor1 = { r: 0, g: 0, b: 0, a: 0 };
const tempColor2 = { r: 0, g: 0, b: 0, a: 0 };
export function getColorConverter<
  Settings extends ColorModeSettings & {
    readonly colorMode: Exclude<ColorModeSettings["colorMode"], "rgba-fields">;
  },
>(settings: Settings, minValue: number, maxValue: number): ColorConverter {
  switch (settings.colorMode) {
    case "flat": {
      const flatColor = stringToRgba(tempColor1, settings.flatColor);
      rgbaToLinear(flatColor, flatColor);
      return (output: ColorRGBA, _colorValue: number) => {
        output.r = flatColor.r;
        output.g = flatColor.g;
        output.b = flatColor.b;
        output.a = flatColor.a;
      };
    }
    case "gradient": {
      const valueDelta = Math.max(maxValue - minValue, Number.EPSILON);
      const minColor = stringToRgba(tempColor1, settings.gradient[0]);
      const maxColor = stringToRgba(tempColor2, settings.gradient[1]);
      rgbaToLinear(minColor, minColor);
      rgbaToLinear(maxColor, maxColor);
      return (output: ColorRGBA, colorValue: number) => {
        const frac = Math.max(0, Math.min((colorValue - minValue) / valueDelta, 1));
        rgbaGradient(output, minColor, maxColor, frac);
      };
    }
    case "colormap": {
      const valueDelta = Math.max(maxValue - minValue, Number.EPSILON);
      const lookup = colorMapLookup(settings.colorMap);
      return (output: ColorRGBA, colorValue: number) => {
        const frac = Math.max(0, Math.min((colorValue - minValue) / valueDelta, 1));
        const offset = Math.trunc(frac * (COLOR_MAP_LOOKUP_SIZE - 1)) * 3;
        output.r = lookup[offset]!;
        output.g = lookup[offset + 1]!;
        output.b = lookup[offset + 2]!;
        output.a = settings.explicitAlpha;
      };
    }
    case "rgb":
      return (output: ColorRGBA, colorValue: number) => {
        getColorBgra(output, colorValue);
        output.a = settings.explicitAlpha;
      };
    case "rgba":
      return getColorBgra;
  }
}

// 0xaarrggbb
// Matches rviz behavior:
// https://github.com/ros-visualization/rviz/blob/a60b334fd10785a6b74893189fcebbd419d468e4/src/rviz/default_plugin/point_cloud_transformers.cpp#L383-L406
function getColorBgra(output: ColorRGBA, colorValue: number): void {
  const num = colorValue >>> 0;
  output.a = ((num & 0xff000000) >>> 24) / 255;
  output.r = ((num & 0x00ff0000) >>> 16) / 255;
  output.g = ((num & 0x0000ff00) >>> 8) / 255;
  output.b = ((num & 0x000000ff) >>> 0) / 255;
}

// taken from http://docs.ros.org/jade/api/rviz/html/c++/point__cloud__transformers_8cpp_source.html
// line 47
function rainbowLinear(output: ColorRGBA, pct: number): void {
  const h = (1.0 - THREE.MathUtils.clamp(pct, 0, 1)) * 5.0 + 1.0;
  const i = Math.floor(h);
  let f = h % 1;
  // if i is even
  if (i % 2 < 1) {
    f = 1.0 - f;
  }
  const n = SRGBToLinear(1.0 - f);
  if (i <= 1) {
    output.r = n;
    output.g = 0;
    output.b = 1;
  } else if (i === 2) {
    output.r = 0;
    output.g = n;
    output.b = 1;
  } else if (i === 3) {
    output.r = 0;
    output.g = 1;
    output.b = n;
  } else if (i === 4) {
    output.r = n;
    output.g = 1;
    output.b = 0;
  } else {
    output.r = 1;
    output.g = n;
    output.b = 0;
  }
  output.a = 1;
}

const kRedVec4 = new THREE.Vector4(0.13572138, 4.6153926, -42.66032258, 132.13108234);
const kGreenVec4 = new THREE.Vector4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
const kBlueVec4 = new THREE.Vector4(0.1066733, 12.64194608, -60.58204836, 110.36276771);
const kRedVec2 = new THREE.Vector2(-152.94239396, 59.28637943);
const kGreenVec2 = new THREE.Vector2(4.27729857, 2.82956604);
const kBlueVec2 = new THREE.Vector2(-89.90310912, 27.34824973);
const v4 = new THREE.Vector4();
const v2 = new THREE.Vector2();

// adapted from https://gist.github.com/mikhailov-work/0d177465a8151eb6ede1768d51d476c7
function turboLinear(output: ColorRGBA, pct: number): void {
  // Clamp the input between [0.0, 1.0], then scale to the range [0.01, 1.0]
  const x = THREE.MathUtils.clamp(pct, 0.0, 1.0) * 0.99 + 0.01;
  v4.set(1, x, x * x, x * x * x);
  v2.set(v4.z, v4.w);
  v2.multiplyScalar(v4.z);
  output.r = SRGBToLinear(THREE.MathUtils.clamp(v4.dot(kRedVec4) + v2.dot(kRedVec2), 0, 1));
  output.g = SRGBToLinear(THREE.MathUtils.clamp(v4.dot(kGreenVec4) + v2.dot(kGreenVec2), 0, 1));
  output.b = SRGBToLinear(THREE.MathUtils.clamp(v4.dot(kBlueVec4) + v2.dot(kBlueVec2), 0, 1));
  output.a = 1;
}

function polynomialLinear(output: ColorRGBA, pct: number, map: "viridis" | "plasma"): void {
  output.r = output.g = output.b = 0;
  const terms = COLOR_MAP_POLYNOMIALS[map];
  for (let i = terms.length - 1; i >= 0; i--) {
    const [r, g, b] = terms[i]!;
    output.r = output.r * pct + r;
    output.g = output.g * pct + g;
    output.b = output.b * pct + b;
  }
  output.r = SRGBToLinear(THREE.MathUtils.clamp(output.r, 0, 1));
  output.g = SRGBToLinear(THREE.MathUtils.clamp(output.g, 0, 1));
  output.b = SRGBToLinear(THREE.MathUtils.clamp(output.b, 0, 1));
  output.a = 1;
}

/** Writes the linear color at `pct` (0 to 1) of a color map */
function colorMapLinear(output: ColorRGBA, pct: number, map: ColorMap): void {
  switch (map) {
    case "turbo":
      turboLinear(output, pct);
      return;
    case "rainbow":
      rainbowLinear(output, pct);
      return;
    case "viridis":
    case "plasma":
      polynomialLinear(output, pct, map);
      return;
    case "gray":
      output.r = output.g = output.b = SRGBToLinear(pct);
      output.a = 1;
      return;
  }
  throw new Error(`Unrecognized color map: ${map as string}`);
}

const COLOR_MAP_LOOKUP_SIZE = 65535;
const colorMapLookups = new Map<ColorMap, Float32Array>();

/** The linear RGB colors of a map from its start to its end, computed once */
function colorMapLookup(map: ColorMap): Float32Array {
  let lookup = colorMapLookups.get(map);
  if (!lookup) {
    lookup = new Float32Array(COLOR_MAP_LOOKUP_SIZE * 3);
    const color = { r: 0, g: 0, b: 0, a: 0 };
    for (let i = 0; i < COLOR_MAP_LOOKUP_SIZE; i++) {
      colorMapLinear(color, i / (COLOR_MAP_LOOKUP_SIZE - 1), map);
      lookup[i * 3] = color.r;
      lookup[i * 3 + 1] = color.g;
      lookup[i * 3 + 2] = color.b;
    }
    colorMapLookups.set(map, lookup);
  }
  return lookup;
}

/**
 * Mutates output to select optimal color settings given a list of fields
 * @param output - settings object to apply auto selection of colorfield to
 * @param fields - array of string field names. PointField names should already have been checked for support
 * @param { supportsPackedRgbModes, supportsRgbaFieldsMode } - whether or not the message supports packed rgb modes or rgba fields mode
 */

export function autoSelectColorSettings<Settings extends ColorModeSettings>(
  output: Settings,
  fields: string[],
  {
    supportsPackedRgbModes,
    supportsRgbaFieldsMode,
  }: { supportsPackedRgbModes: boolean; supportsRgbaFieldsMode?: boolean },
): void {
  const bestField = bestColorByField(fields, { supportsPackedRgbModes });

  if (!bestField) {
    return;
  }

  output.colorField = bestField;
  switch (bestField.toLowerCase()) {
    case "rgb":
      output.colorMode = "rgb";
      break;
    case "rgba":
      output.colorMode = "rgba";
      break;
    default: // intensity, z, etc
      output.colorMode = "colormap";
      output.colorMap = "turbo";
      break;
  }

  if (supportsRgbaFieldsMode === true) {
    // does not depend on color field, so it's fine to leave as last was
    if (hasSeparateRgbaFields(fields)) {
      output.colorMode = "rgba-fields";
      return;
    }
  }
}

const tempColor = { r: 0, g: 0, b: 0, a: 0 };
export function colorHasTransparency<Settings extends ColorModeSettings>(
  settings: Settings,
): boolean {
  switch (settings.colorMode) {
    case "flat":
      return stringToRgba(tempColor, settings.flatColor).a < 1.0;
    case "gradient":
      return (
        stringToRgba(tempColor, settings.gradient[0]).a < 1.0 ||
        stringToRgba(tempColor, settings.gradient[1]).a < 1.0
      );
    case "colormap":
    case "rgb":
      return settings.explicitAlpha < 1.0;
    case "rgba":
    case "rgba-fields":
      // It's too expensive to check the alpha value of each color. Just assume it's transparent
      return true;
  }
}
