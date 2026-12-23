/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import { PointRaster, splatsFootprints } from "./PointRaster";
import { RasterPoints } from "./RasterPoints";
import { SurfaceClock, surfaceSize } from "./SurfaceFill";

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
    // 262k points reaching 2 pixels on 1236x2745 pixels (412x915 CSS pixels at a pixel ratio of 3):
    // 2 * 262144 * 25 = 13.1M splat taps vs 3.39M * 25 = 84.8M search taps
    expect(splatsFootprints([{ drawCount: 262_144 }], [2], 1236 * 2745)).toBe(true);
  });

  it("searches when there are more than half as many points as pixels", () => {
    expect(splatsFootprints([{ drawCount: 2_000_000 }], [2], 1236 * 2745)).toBe(false);
    expect(splatsFootprints([{ drawCount: 501 }], [1], 1000)).toBe(false);
    expect(splatsFootprints([{ drawCount: 500 }], [1], 1000)).toBe(true);
  });

  it("doesn't let a few large points make many small ones search", () => {
    // 2 * (289 + 1.1M) = 2.2M splat taps vs 1920x1080 * 289 = 599M search taps
    const sets = [{ drawCount: 1 }, { drawCount: 1_100_000 }];
    expect(splatsFootprints(sets, [8, 0], 1920 * 1080)).toBe(true);
  });
});

describe("PointRaster", () => {
  // The fake renderer's drawing buffer is 100x100 at a pixel ratio of 1
  it.each([
    {
      sets: [
        [1000, 5],
        [3000, 5],
      ],
      radii: [2, 2],
    },
    // The small set alone would splat, but its footprints would hide the other set's centers
    {
      sets: [
        [1000, 5],
        [6000, 5],
      ],
      radii: [0, 0],
    },
    // A searched frame would lose the large points' edges where a nearer small point is centered
    {
      sets: [
        [100, 3],
        [6000, 1],
      ],
      radii: [1, 0],
    },
    // Points covering only their own pixel draw the same either way and don't count
    {
      sets: [
        [100, 3],
        [60_000, 1],
      ],
      radii: [1, 0],
    },
  ])("uses one strategy for all sets: $sets", ({ sets, radii }) => {
    const renderer = new THREE.WebGPURenderer();
    const scene = new THREE.Scene();
    const raster = new PointRaster(renderer, scene, { logDepth: false });
    const points = sets.map(([count, size]) => makePoints(count!, size!));
    scene.add(...points);
    scene.updateMatrixWorld();

    raster.prepare(new THREE.PerspectiveCamera());

    expect(points.map(splatRadius)).toEqual(radii);
    raster.dispose();
  });

  it("leaves each set to the raster for its shape", () => {
    const renderer = new THREE.WebGPURenderer();
    const scene = new THREE.Scene();
    const pointRaster = new PointRaster(renderer, scene, { logDepth: false });
    const surfaceRaster = new PointRaster(renderer, scene, { logDepth: false, shape: "surface" });
    const circles = makePoints(10, 2);
    const surface = makePoints(10, 2);
    surface.setShape("surface");
    const cubes = makePoints(10, 2);
    cubes.setShape("cube");
    scene.add(circles, surface, cubes);
    scene.updateMatrixWorld();
    const camera = new THREE.PerspectiveCamera();
    const drawn = () => {
      pointRaster.prepare(camera);
      surfaceRaster.prepare(camera);
      return [pointRaster.drawnSets(), surfaceRaster.drawnSets()];
    };

    expect(drawn()).toEqual([1, 1]);

    // A set that changes shape gets passes for the other raster's buffers
    const before = surface.rasterData;
    surface.setShape("point");
    expect(drawn()).toEqual([2, 0]);
    expect(surface.rasterData).not.toBe(before);

    pointRaster.dispose();
    surfaceRaster.dispose();
  });
});

describe("surfaceSize", () => {
  it("uses one sample per CSS pixel", () => {
    expect(surfaceSize(1236, 2745, 3)).toEqual({ width: 412, height: 915 });
    expect(surfaceSize(1000, 800, 1)).toEqual({ width: 1000, height: 800 });
  });

  it("stays within a fixed number of samples on large screens", () => {
    const { width, height } = surfaceSize(3840, 2160, 1);
    expect(width * height).toBeLessThan(1_010_000);
    expect(width / height).toBeCloseTo(16 / 9, 2);
  });

  it("never enlarges a zoomed-out page", () => {
    expect(surfaceSize(500, 400, 0.5)).toEqual({ width: 500, height: 400 });
  });
});

describe("SurfaceClock", () => {
  const fixedToScene = new THREE.Matrix4();
  const camera = new THREE.PerspectiveCamera();

  it("averages over a fixed time while the scene moves, at any frame rate", () => {
    for (const rate of [30, 60]) {
      const clock = new SurfaceClock();
      clock.advance(camera, { fixedToScene, time: 5, now: 100 });
      const next = { fixedToScene, time: 5 + 1 / rate, now: 100 + 1 / rate };
      expect(clock.advance(camera, next).frames).toBeCloseTo(0.4 * rate, 5);
      expect(clock.settling()).toBe(true);
    }
  });

  it("starts over on the first frame and after a seek", () => {
    const clock = new SurfaceClock();
    expect(clock.advance(camera, { fixedToScene, time: 5, now: 100 }).frames).toBe(0);
    expect(clock.advance(camera, { fixedToScene, time: 4, now: 100.02 }).frames).toBe(0);
    expect(clock.advance(camera, { fixedToScene, time: 9, now: 100.04 }).frames).toBe(0);
  });

  it("comes to rest when the same frame repeats", () => {
    const clock = new SurfaceClock();
    clock.advance(camera, { fixedToScene, time: 5, now: 100 });
    let repeats = 0;
    while (clock.settling() && repeats < 100) {
      clock.advance(camera, { fixedToScene, time: 5, now: 100 });
      repeats++;
    }
    expect(repeats).toBe(8);
    expect(clock.advance(camera, { fixedToScene, time: 5, now: 101 }).frames).toBe(0);
  });

  it("treats a moving robot under a still camera as motion", () => {
    const clock = new SurfaceClock();
    clock.advance(camera, { fixedToScene, time: 5, now: 100 });
    const moved = new THREE.Matrix4().makeTranslation(-0.1, 0, 0);
    const next = { fixedToScene: moved, time: 5, now: 100.02 };
    expect(clock.advance(camera, next).frames).toBeGreaterThan(2);
  });
});
