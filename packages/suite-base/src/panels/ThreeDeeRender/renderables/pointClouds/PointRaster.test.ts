// SPDX-License-Identifier: MPL-2.0

import { splatsFootprints } from "./PointRaster";

describe("splatsFootprints", () => {
  it("splats a lidar scan on a high-DPI phone screen", () => {
    // 262k points on 1236x2745 pixels (412x915 CSS pixels at a pixel ratio of 3)
    expect(splatsFootprints(262_144, 1236 * 2745)).toBe(true);
  });

  it("searches when there are more than half as many points as pixels", () => {
    expect(splatsFootprints(2_000_000, 1236 * 2745)).toBe(false);
    expect(splatsFootprints(501, 1000)).toBe(false);
    expect(splatsFootprints(500, 1000)).toBe(true);
  });
});
