// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { colorModeSettingsFields } from "../settingsNodes/colorMode";
import { bitVoxelGridSettingsNode } from "../settingsNodes/voxelGrids";
import type { ColorMap } from "./colorMaps";
import { getColorConverter, typicalRange } from "./colorMode";

describe("color maps", () => {
  // The first, middle and last color in Matplotlib
  it.each([
    ["viridis", ["#440154", "#21918c", "#fde725"]],
    ["plasma", ["#0d0887", "#cc4778", "#f0f921"]],
    ["gray", ["#000000", "#808080", "#ffffff"]],
  ] as const)("draws %s", (colorMap, expected) => {
    const convert = getColorConverter(
      {
        colorMode: "colormap",
        colorMap,
        explicitAlpha: 0.5,
        flatColor: "",
        gradient: ["", ""],
      },
      10,
      30,
    );
    expected.forEach((hex, i) => {
      const color = { r: 0, g: 0, b: 0, a: 0 };
      convert(color, 10 + i * 10);
      expect(color.a).toBe(0.5);
      const drawn = new THREE.Color(color.r, color.g, color.b).convertLinearToSRGB();
      const wanted = new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);
      for (const channel of ["r", "g", "b"] as const) {
        // The maps are fits, within 5 of 255 steps
        expect(Math.abs(drawn[channel] - wanted[channel])).toBeLessThan(5 / 255);
      }
    });
  });
});

describe("color map options", () => {
  const { colorMap: field } = colorModeSettingsFields({
    config: { colorMode: "colormap" },
    defaults: { gradient: ["", ""] },
    modifiers: { supportsPackedRgbModes: false, supportsRgbaFieldsMode: false },
  });
  const options = (field as unknown as { options: { value: ColorMap; colors: string[] }[] })
    .options;

  it.each(options)("shows $value in the colors the points get", ({ value, colors }) => {
    const convert = getColorConverter(
      {
        colorMode: "colormap",
        colorMap: value,
        explicitAlpha: 1,
        flatColor: "",
        gradient: ["", ""],
      },
      0,
      1,
    );
    const stops = colors.map((color) => color.match(/\d+/g)!.map(Number));
    // Also between the colors of the bar, where CSS blends two of them; within 3 of 255 steps
    for (let position = 0; position <= 1; position += 0.005) {
      const at = position * (stops.length - 1);
      const low = stops[Math.floor(at)]!;
      const high = stops[Math.ceil(at)]!;
      const color = { r: 0, g: 0, b: 0, a: 0 };
      convert(color, position);
      const drawn = new THREE.Color(color.r, color.g, color.b).convertLinearToSRGB().toArray();
      drawn.forEach((channel, i) => {
        const shown = low[i]! + (high[i]! - low[i]!) * (at % 1);
        expect(Math.abs(shown - channel * 255)).toBeLessThan(3);
      });
    }
  });

  it("marks the color maps among the modes of a bit-packed voxel grid", () => {
    const { colorMode } = bitVoxelGridSettingsNode({ name: "/voxels" }, {}).fields!;
    const modes = (colorMode as unknown as { options: { value: string; colors?: string[] }[] })
      .options;
    expect(modes.filter(({ colors }) => colors).map(({ value }) => value)).toEqual([
      "rainbow",
      "turbo",
    ]);
  });
});

describe("typicalRange", () => {
  it("ignores a few extreme values", () => {
    // 0 to 99, and one very bright reflector per hundred points
    const values = Float32Array.from({ length: 101_000 }, (_, i) =>
      i % 101 === 100 ? 100_000 : i % 101,
    );
    const [min, max] = typicalRange(values)!;
    expect(min).toBeGreaterThan(-10);
    expect(min).toBeLessThan(0);
    expect(max).toBeGreaterThan(90);
    expect(max).toBeLessThan(100);
  });

  it("starts 7 % below the lowest typical value", () => {
    expect(typicalRange([100, 200])).toEqual([93, 200]);
  });

  it("skips values that aren't finite", () => {
    expect(typicalRange([Number.NaN, 0, 100, Infinity, -Infinity])).toEqual([
      -7.000000000000001, 100,
    ]);
  });

  it.each([[[]], [[5, 5, 5]], [[Number.NaN]]])("has no range for %j", (values) => {
    expect(typicalRange(values)).toBeUndefined();
  });
});
