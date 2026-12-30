// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { distanceAlongAxis, distanceToPolyline, RingDrag } from "./frameHandleGeometry";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A ray from `from` through `to` */
const ray = (from: THREE.Vector3, to: THREE.Vector3) =>
  new THREE.Ray(from, to.clone().sub(from).normalize());

describe("distanceToPolyline", () => {
  const line = [{ x: 0, y: 0 }, { x: 10, y: 0 }, undefined, { x: 20, y: 0 }, { x: 20, y: 10 }];

  it("measures to the closest part of the line", () => {
    expect(distanceToPolyline({ x: 5, y: 3 }, line)).toBe(3);
    expect(distanceToPolyline({ x: 24, y: 13 }, line)).toBe(5);
  });

  it("leaves out gaps", () => {
    expect(distanceToPolyline({ x: 15, y: 0 }, line)).toBe(5);
    expect(distanceToPolyline({ x: 0, y: 0 }, [{ x: 0, y: 0 }, undefined])).toBe(Infinity);
  });
});

describe("distanceAlongAxis", () => {
  it("finds the point of the axis below the pointer", () => {
    const axis = v(0, 0.6, 0.8);
    const origin = v(1, 2, 3);
    const target = origin.clone().addScaledVector(axis, 2.5);
    expect(distanceAlongAxis(ray(v(10, -4, 7), target), origin, axis)).toBeCloseTo(2.5);
  });

  it("gives nothing along the axis or behind the camera", () => {
    expect(distanceAlongAxis(ray(v(0, 0, 9), v(0, 0, 0)), v(0, 0, 0), v(0, 0, 1))).toBeUndefined();
    expect(distanceAlongAxis(ray(v(0, 5, 0), v(0, 9, 0)), v(0, 0, 0), v(1, 0, 0))).toBeUndefined();
  });
});

describe("RingDrag", () => {
  const camera = v(0, 0, 10);
  const toScreen = ({ x, y }: THREE.Vector3) => ({ x: x * 100, y: -y * 100 });
  const pointer = (x: number, y: number) =>
    [ray(camera, v(x, y, 0)), toScreen(v(x, y, 0))] as const;

  it("follows the pointer around the center, over more than one turn", () => {
    const [startRay, cursor] = pointer(1, 0);
    const drag = new RingDrag({
      origin: v(0, 0, 0),
      axis: v(0, 0, 1),
      view: v(0, 0, -1),
      ray: startRay,
      cursor,
      radius: 1,
      toScreen,
    });
    expect(drag.update(...pointer(0, 2))).toBeCloseTo(90);
    expect(drag.update(...pointer(-1, 0.1))).toBeCloseTo(174.29, 1);
    expect(drag.update(...pointer(-1, -1))).toBeCloseTo(225);
    expect(drag.update(...pointer(1, -1))).toBeCloseTo(315);
    expect(drag.update(...pointer(0, 1))).toBeCloseTo(450);
    expect(drag.update(...pointer(1, 0))).toBeCloseTo(360);
  });

  it("turns the other way when seen from below", () => {
    const [startRay, cursor] = pointer(1, 0);
    const drag = new RingDrag({
      origin: v(0, 0, 0),
      axis: v(0, 0, -1),
      view: v(0, 0, -1),
      ray: startRay,
      cursor,
      radius: 1,
      toScreen,
    });
    expect(drag.update(...pointer(0, 1))).toBeCloseTo(-90);
  });

  it("moves the near side with the pointer when seen from the edge", () => {
    // A ring around y, seen along -z: its near side moves right when it turns
    const [startRay, cursor] = pointer(0, 0);
    const drag = new RingDrag({
      origin: v(0, 0, 0),
      axis: v(0, 1, 0),
      view: v(0, 0, -1),
      ray: startRay,
      cursor,
      radius: 1,
      toScreen,
    });
    expect(drag.update(...pointer(Math.PI / 6, 0))).toBeCloseTo(30);
    // Across the ring nothing turns
    expect(drag.update(...pointer(0, 1))).toBeCloseTo(0);
  });
});
