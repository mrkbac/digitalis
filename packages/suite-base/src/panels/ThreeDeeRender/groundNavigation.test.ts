// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { GroundView, groundPan, groundZoomAnchor } from "./groundNavigation";

const SIZE = { width: 800, height: 600 };

/** A camera `distance` from the origin, `phi` degrees off straight down, looking along +Y */
function perspectiveView(phi: number, distance: number): GroundView {
  const camera = new THREE.PerspectiveCamera(45, SIZE.width / SIZE.height, 0.5, 5000);
  const angle = THREE.MathUtils.degToRad(phi);
  camera.position.set(0, -Math.sin(angle) * distance, Math.cos(angle) * distance);
  camera.rotation.set(angle, 0, 0);
  camera.updateMatrixWorld();
  return { camera, target: new THREE.Vector3(), distance, ...SIZE };
}

/** Where a point is on the canvas after the camera moved along the ground */
function project({ camera }: GroundView, point: THREE.Vector3, shift: THREE.Vector2) {
  const moved = camera.clone();
  moved.position.x += shift.x;
  moved.position.y += shift.y;
  moved.updateMatrixWorld();
  const ndc = point.clone().project(moved);
  return { x: ((ndc.x + 1) / 2) * SIZE.width, y: ((1 - ndc.y) / 2) * SIZE.height };
}

describe("groundPan", () => {
  it.each([
    [0, 20],
    [60, 20],
    [60, 1],
    [70, 200],
  ])("keeps the ground under the cursor (phi %d, distance %d)", (phi, distance) => {
    const view = perspectiveView(phi, distance);
    const grabbed = new THREE.Vector3(0.1 * distance, 0.05 * distance, 0);
    const from = project(view, grabbed, new THREE.Vector2());
    const to = { x: from.x - 40, y: from.y + 30 };

    const after = project(view, grabbed, groundPan(view, from, to));

    expect(after.x).toBeCloseTo(to.x);
    expect(after.y).toBeCloseTo(to.y);
  });

  it("stays bounded, but keeps moving, when dragging the sky", () => {
    const view = perspectiveView(85, 10);
    const shift = groundPan(view, { x: 400, y: 20 }, { x: 400, y: 80 });
    // 60 of 600 px at 10 m with a 45 degree view is 0.83 m; at most 4 times that
    expect(shift.x).toBeCloseTo(0);
    expect(shift.y).toBeCloseTo(0.8284 * 4, 2);
  });

  it("keeps moving when the camera is level with its target", () => {
    const view = perspectiveView(90, 10);
    expect(groundPan(view, { x: 400, y: 500 }, { x: 340, y: 500 }).x).toBeGreaterThan(0.4);
  });

  it("keeps the point under the cursor in the orthographic view", () => {
    const camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.5, 5000);
    camera.position.set(0, 0, 100);
    camera.rotation.set(0, 0, Math.PI / 2);
    // 0.1 m per pixel; the view is turned, so screen right is +Y
    const view = { camera, target: new THREE.Vector3(), distance: 60, ...SIZE };
    const shift = groundPan(view, { x: 100, y: 100 }, { x: 150, y: 100 });
    expect(shift.x).toBeCloseTo(0);
    expect(shift.y).toBeCloseTo(-5);
  });
});

describe("groundZoomAnchor", () => {
  it("finds the ground point under the cursor", () => {
    const view = perspectiveView(60, 20);
    const point = new THREE.Vector3(3, -2, 0);
    const anchor = groundZoomAnchor(view, project(view, point, new THREE.Vector2()));
    expect(anchor.distanceTo(point)).toBeCloseTo(0);
  });

  it("doesn't depend on the projection matrix, which a map layer replaces", () => {
    const view = perspectiveView(60, 20);
    const point = new THREE.Vector3(3, -2, 0);
    const cursor = project(view, point, new THREE.Vector2());
    view.camera.projectionMatrixInverse.makeScale(0, 0, 0);
    expect(groundZoomAnchor(view, cursor).distanceTo(point)).toBeCloseTo(0);
  });

  it("stays within reach when the cursor points at the sky", () => {
    const view = perspectiveView(85, 10);
    const anchor = groundZoomAnchor(view, { x: 400, y: 0 });
    expect(anchor.z).toBe(0);
    expect(anchor.distanceTo(view.camera.position)).toBeLessThanOrEqual(41);
  });
});
