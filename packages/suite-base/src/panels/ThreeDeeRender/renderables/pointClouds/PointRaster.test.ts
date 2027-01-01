/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import { footprintRadius, PointRaster, splatsFootprints } from "./PointRaster";
import { RasterPoints } from "./RasterPoints";
import { TILE_WORDS, TileCuller } from "./TileCuller";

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

describe("footprintRadius", () => {
  /** Share of a CSS pixel that a point covers */
  const covered = (pointSize: number, ratio: number, restRatio: number) => {
    const r = footprintRadius({ pointSize, square: false }, ratio, restRatio);
    let pixels = 0;
    for (let y = -20; y <= 20; y++) {
      for (let x = -20; x <= 20; x++) {
        pixels += x * x + y * y <= r * r ? 1 : 0;
      }
    }
    return pixels / ratio ** 2;
  };

  it("is the plain radius at rest", () => {
    expect(footprintRadius({ pointSize: 1.5, square: false }, 2, 2)).toBe(1.5);
    expect(footprintRadius({ pointSize: 0.1, square: false }, 1, 1)).toBe(0.5);
  });

  it.each([
    { pointSize: 1.5, rest: 2 },
    { pointSize: 1.5, rest: 3 },
    { pointSize: 2, rest: 2 },
    { pointSize: 4, rest: 2 },
  ])("covers about as much as at rest, never much less: %o", ({ pointSize, rest }) => {
    for (let scale = 7 / 8; scale >= 1 / rest; scale -= 1 / 8) {
      const share = covered(pointSize, rest * scale, rest) / covered(pointSize, rest, rest);
      expect(share).toBeGreaterThan(0.7);
      expect(share).toBeLessThan(2.3);
    }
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

  it("keeps points in front of the 2D camera on its first frame", () => {
    const renderer = new THREE.WebGPURenderer();
    const scene = new THREE.Scene();
    const raster = new PointRaster(renderer, scene, { logDepth: false });
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 5000);

    raster.prepare(camera);

    // The passes drop points outside WebGPU's depth range of 0 to 1
    const depth = new THREE.Vector3(0, 0, -5).applyMatrix4(camera.projectionMatrix).z;
    expect(depth).toBeGreaterThanOrEqual(0);
    expect(depth).toBeLessThanOrEqual(1);
    raster.dispose();
  });

  it("measures the density of the remaining parts when one goes, or their first pose comes", () => {
    const makePart = (name: string, posesOf?: RasterPoints) => {
      const part = new RasterPoints(name, posesOf ? { posesOf } : { scanSlots: 4 });
      part.setArrays(new Float32Array(3000), new Uint8Array(4000), new Uint16Array(1000));
      part.setTiles(new Uint32Array(TILE_WORDS));
      part.tileCount = 1;
      part.drawCount = 1000;
      return part;
    };
    const owner = makePart("owner");
    const second = makePart("second", owner);
    const third = makePart("third", owner);
    const renderer = new THREE.WebGPURenderer();
    const scene = new THREE.Scene();
    scene.add(owner, second, third);
    const raster = new PointRaster(renderer, scene, { logDepth: false });
    const measure = vi.spyOn(TileCuller.prototype, "measure");
    const measured = () => {
      measure.mockClear();
      raster.prepare(new THREE.PerspectiveCamera());
      return measure.mock.calls.length;
    };

    expect(measured()).toBe(3);
    expect(measured()).toBe(0);

    owner.drawCount = 0;
    expect(measured()).toBe(2);
    expect(measured()).toBe(0);

    // The poses are in the part that has no points now
    owner.markPoses(0, 1, { hasNew: true });
    expect(measured()).toBe(2);
    expect(measured()).toBe(0);

    measure.mockRestore();
    raster.dispose();
  });
});
