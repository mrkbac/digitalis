// SPDX-License-Identifier: MPL-2.0

import {
  copyPositions,
  createTileOrder,
  createTileSpheres,
  MIN_TILE_DRAW,
  TILE_POINTS,
} from "./scanTiles";

function createScanTiles(positions: Float32Array) {
  const order = createTileOrder(positions);
  const stored = new Float32Array(positions.length);
  copyPositions(positions, order, stored);
  return { order, spheres: createTileSpheres(stored) };
}

/** Points on the ground around a sensor, denser near it */
function ground(count: number): Float32Array {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const distance = 2 + 60 * ((i % 128) / 128) ** 2;
    const angle = i * 0.0123;
    positions.set([distance * Math.cos(angle), distance * Math.sin(angle), (i % 7) * 0.01], i * 3);
  }
  return positions;
}

describe("scan tiles", () => {
  it("holds every point once", () => {
    const { order, spheres } = createScanTiles(ground(5000));

    expect(Array.from(order!).toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: 5000 }, (_, i) => i),
    );
    expect(spheres).toHaveLength(Math.ceil(5000 / TILE_POINTS) * 4);
  });

  it("puts each tile's points in its sphere, much smaller than the scan", () => {
    const positions = ground(100_000);

    const { order, spheres } = createScanTiles(positions);

    const radii = [];
    for (let i = 0; i < 100_000; i++) {
      const [x, y, z, radius] = spheres.subarray(Math.floor(i / TILE_POINTS) * 4);
      const p = positions.subarray(order![i]! * 3);
      expect(Math.hypot(p[0]! - x!, p[1]! - y!, p[2]! - z!)).toBeLessThanOrEqual(radius! + 1e-4);
      radii.push(radius!);
    }
    expect(radii.toSorted((a, b) => a - b)[50_000]).toBeLessThan(15);
  });

  it("spreads the first points of a tile over all of it", () => {
    const count = 1000;
    const line = Float32Array.from({ length: count * 3 }, (_, i) => (i % 3 === 0 ? i / 3 : 0));

    const first = Array.from(createScanTiles(line).order!.subarray(0, 50)).toSorted(
      (a, b) => a - b,
    );

    const gaps = first.slice(1).map((value, i) => value - first[i]!);
    expect(Math.max(...gaps)).toBeLessThanOrEqual((3 * count) / 50);
  });

  it("keeps points without a position apart from the others", () => {
    const positions = ground(4 * TILE_POINTS);
    for (let i = 0; i < 2 * TILE_POINTS; i++) {
      positions[i * 6 + (i % 3)] = i % 2 === 0 ? NaN : Infinity;
    }

    const { spheres } = createScanTiles(positions);

    expect([3, 7, 11, 15].map((at) => spheres[at]! >= 0)).toEqual([true, true, false, false]);
  });

  it("leaves small scans in their order", () => {
    expect(createScanTiles(ground(MIN_TILE_DRAW)).order).toBeUndefined();
  });

  it("takes points that are all in one place", () => {
    const { order, spheres } = createScanTiles(new Float32Array(3000 * 3).fill(1));

    expect(new Set(order).size).toBe(3000);
    expect(Array.from(spheres.subarray(0, 4))).toEqual([1, 1, 1, 0]);
  });

  it("has points far from the origin in their sphere, whose center is rounded", () => {
    const x = [1_000_000, 1_000_000.0625];

    const [center, , , radius] = createTileSpheres(Float32Array.of(x[0]!, 0, 0, x[1]!, 0, 0));

    for (const each of x) {
      expect(Math.abs(each - center!)).toBeLessThanOrEqual(radius!);
    }
  });
});
