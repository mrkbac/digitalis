// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

// The color maps on the CPU. Kept free of three.js, so the settings and the panel guide can show
// them. colorMapNodes.ts has the same maps for the graphics card.

import type { ColorRGBA } from "../ros";
import { COLOR_MAP_POLYNOMIALS } from "./colorMapPolynomials";

export type ColorMap = "turbo" | "viridis" | "plasma" | "gray" | "rainbow";

function clamp01(x: number): number {
  return Math.max(0, Math.min(x, 1));
}

// taken from http://docs.ros.org/jade/api/rviz/html/c++/point__cloud__transformers_8cpp_source.html
// line 47
function rainbowSrgb(output: ColorRGBA, pct: number): void {
  const h = (1.0 - pct) * 5.0 + 1.0;
  const i = Math.floor(h);
  let f = h % 1;
  // if i is even
  if (i % 2 < 1) {
    f = 1.0 - f;
  }
  const n = 1.0 - f;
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
}

/** The polynomial `terms` (constant term first) at `x`, kept between 0 and 1 */
function polynomial(x: number, terms: readonly number[]): number {
  return clamp01(terms.reduceRight((sum, term) => sum * x + term, 0));
}

const TURBO_RED = [0.13572138, 4.6153926, -42.66032258, 132.13108234, -152.94239396, 59.28637943];
const TURBO_GREEN = [0.09140261, 2.19418839, 4.84296658, -14.18503333, 4.27729857, 2.82956604];
const TURBO_BLUE = [0.1066733, 12.64194608, -60.58204836, 110.36276771, -89.90310912, 27.34824973];

// adapted from https://gist.github.com/mikhailov-work/0d177465a8151eb6ede1768d51d476c7
function turboSrgb(output: ColorRGBA, pct: number): void {
  // Scale to the range [0.01, 1.0]
  const x = pct * 0.99 + 0.01;
  output.r = polynomial(x, TURBO_RED);
  output.g = polynomial(x, TURBO_GREEN);
  output.b = polynomial(x, TURBO_BLUE);
}

function fittedSrgb(output: ColorRGBA, pct: number, map: "viridis" | "plasma"): void {
  output.r = output.g = output.b = 0;
  const terms = COLOR_MAP_POLYNOMIALS[map];
  for (let i = terms.length - 1; i >= 0; i--) {
    const [r, g, b] = terms[i]!;
    output.r = output.r * pct + r;
    output.g = output.g * pct + g;
    output.b = output.b * pct + b;
  }
  output.r = clamp01(output.r);
  output.g = clamp01(output.g);
  output.b = clamp01(output.b);
}

/** Writes the opaque sRGB color at `pct` (0 to 1) of a color map */
export function colorMapSrgb(output: ColorRGBA, pct: number, map: ColorMap): void {
  output.a = 1;
  switch (map) {
    case "turbo":
      turboSrgb(output, pct);
      return;
    case "rainbow":
      rainbowSrgb(output, pct);
      return;
    case "viridis":
    case "plasma":
      fittedSrgb(output, pct, map);
      return;
    case "gray":
      output.r = output.g = output.b = pct;
      return;
  }
  throw new Error(`Unrecognized color map: ${map as string}`);
}

/** Enough to stay within 3 of 255 steps of every map. The corners of the rainbow, every fifth, are among them. */
const CSS_COLOR_COUNT = 41;

/** Evenly spaced CSS colors of a map, from its low to its high end */
export function colorMapCssColors(map: ColorMap): string[] {
  const color = { r: 0, g: 0, b: 0, a: 1 };
  return Array.from({ length: CSS_COLOR_COUNT }, (_, i) => {
    colorMapSrgb(color, i / (CSS_COLOR_COUNT - 1), map);
    const [r, g, b] = [color.r, color.g, color.b].map((channel) => Math.round(channel * 255));
    return `rgb(${r}, ${g}, ${b})`;
  });
}
