// SPDX-License-Identifier: MPL-2.0

import { POINT_STEP, scan } from "./lidar";
import type { Box } from "./world";

const SENSOR = { x: 1, y: 2, z: 1, yaw: Math.PI / 2 };
const noNoise = () => 0.5;

type Point = { x: number; y: number; z: number; intensity: number };

function readPoints({ data, count }: ReturnType<typeof scan>): Point[] {
  expect(data.byteLength).toBe(count * POINT_STEP);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Array.from({ length: count }, (_, i) => ({
    x: view.getFloat32(i * POINT_STEP, true),
    y: view.getFloat32(i * POINT_STEP + 4, true),
    z: view.getFloat32(i * POINT_STEP + 8, true),
    intensity: view.getFloat32(i * POINT_STEP + 12, true),
  }));
}

describe("scan", () => {
  it("sees only the floor in an empty world", () => {
    const points = readPoints(scan(SENSOR, [], [], noNoise));
    expect(points.length).toBeGreaterThan(1000);
    for (const { z } of points) {
      expect(z).toBeCloseTo(-SENSOR.z, 4);
    }
  });

  it("hits the front of a box, seen from the turned sensor, and nothing behind it", () => {
    // 3 m ahead of the sensor, which looks along the world's y axis
    const box: Box = {
      x: 1,
      y: 5.5,
      z: 1.5,
      size: [2, 1, 3],
      color: [1, 1, 1],
      kind: "carton",
    };
    const points = readPoints(scan(SENSOR, [box], [], noNoise));
    const ahead = points.filter(({ x, y }) => x > 2 && Math.abs(y) < 0.9);
    const onBox = ahead.filter(({ z }) => z > -0.95);
    expect(onBox.length).toBeGreaterThan(50);
    for (const { x } of onBox) {
      expect(x).toBeCloseTo(3, 4);
    }
    expect(Math.max(...ahead.map(({ x }) => x))).toBeLessThan(3.01);
  });

  it("sees a person as a cylinder", () => {
    const person = { x: 1, y: 6, radius: 0.24, height: 1.75 };
    const points = readPoints(scan(SENSOR, [], [person], noNoise));
    const onPerson = points.filter(({ z }) => z > -0.95);
    expect(onPerson.length).toBeGreaterThan(10);
    for (const { x, y } of onPerson) {
      expect(Math.hypot(x - 4, y)).toBeCloseTo(0.24, 3);
    }
  });
});
