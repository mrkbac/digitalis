/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import { PointRaster, splatsFootprints } from "./PointRaster";
import { RasterPoints } from "./RasterPoints";

vi.mock(
  "three/webgpu",
  async () => await (await import("../../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);

function makePoints(count: number, pointSize: number): RasterPoints {
  const points = new RasterPoints("points");
  points.setArrays(new Float32Array(count * 3), new Uint8Array(count * 4));
  points.drawCount = count;
  points.pointSize = pointSize;
  return points;
}

/** Footprint radius the set's depth and color passes write (0 when the resolve pass searches) */
function splatRadius(points: RasterPoints): number {
  return (points.rasterData as { splatRadius: { value: number } }).splatRadius.value;
}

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

describe("PointRaster", () => {
  // The fake renderer's drawing buffer is 100x100 at a pixel ratio of 1
  it.each([
    { counts: [1000, 3000], splats: true },
    // The small set alone would splat, but its footprints would hide the other set's centers
    { counts: [1000, 6000], splats: false },
  ])("uses one strategy for all sets: $counts", ({ counts, splats }) => {
    const renderer = new THREE.WebGPURenderer();
    const scene = new THREE.Scene();
    const raster = new PointRaster(renderer, scene, { logDepth: false });
    const sets = counts.map((count) => makePoints(count, 5));
    scene.add(...sets);
    scene.updateMatrixWorld();

    raster.prepare(new THREE.PerspectiveCamera());

    expect(sets.map(splatRadius)).toEqual(counts.map(() => (splats ? 2 : 0)));
    raster.dispose();
  });
});
