// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { rgbaGradient, rgbaToLinear, stringToRgba } from "../color";
import type { ColorRGBA } from "../ros";
import {
  bestColorByField,
  type ColorModeSettings,
  hasSeparateRgbaFields,
} from "../settingsNodes/colorMode";
import { type ColorMap, colorMapSrgb } from "./colorMaps";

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

const COLOR_MAP_LOOKUP_SIZE = 65535;
const colorMapLookups = new Map<ColorMap, Float32Array>();

/** The linear RGB colors of a map from its start to its end, computed once */
function colorMapLookup(map: ColorMap): Float32Array {
  let lookup = colorMapLookups.get(map);
  if (!lookup) {
    lookup = new Float32Array(COLOR_MAP_LOOKUP_SIZE * 3);
    const color = { r: 0, g: 0, b: 0, a: 0 };
    for (let i = 0; i < COLOR_MAP_LOOKUP_SIZE; i++) {
      colorMapSrgb(color, i / (COLOR_MAP_LOOKUP_SIZE - 1), map);
      rgbaToLinear(color, color);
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

/** Writes a 0-1 RGBA color as normalized uint8, same as BufferAttribute.setXYZW() */
export function writeColor(
  colors: Uint8Array,
  i: number,
  r: number,
  g: number,
  b: number,
  a: number,
): void {
  const c = i * 4;
  colors[c] = Math.round(r * 255);
  colors[c + 1] = Math.round(g * 255);
  colors[c + 2] = Math.round(b * 255);
  colors[c + 3] = Math.round(a * 255);
}
