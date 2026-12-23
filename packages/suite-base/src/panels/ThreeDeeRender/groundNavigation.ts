// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

/** What the camera looks at: positions share the camera's parent frame, whose +Z is up. */
export type GroundView = {
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  /** Point the camera orbits; the ground is the horizontal plane through it */
  target: THREE.Vector3;
  /** Distance from the (perspective) camera to `target` */
  distance: number;
  /** Canvas size in CSS pixels */
  width: number;
  height: number;
};

/** A cursor position on the canvas, in CSS pixels */
export type CanvasPoint = { x: number; y: number };

/**
 * Toward the horizon the ground under one pixel gets endlessly large. Panning is at most this many
 * times as fast as at the orbit target, and zooming aims at most this many target distances away.
 */
const MAX_REACH = 4;

/** For panning, a camera close to the ground counts as at least this high, in target distances */
const MIN_PAN_HEIGHT = 0.25;

const tempPoint = new THREE.Vector3();

/** Direction from a perspective camera through a cursor position, or the position itself in 2D */
function unproject(view: GroundView, { x, y }: CanvasPoint): THREE.Vector3 {
  const { camera, width, height } = view;
  const ndcX = (x / width) * 2 - 1;
  const ndcY = 1 - (y / height) * 2;
  // From the camera's own parameters: its projection matrix may be a map's, which is too
  // imprecise to invert when zoomed out to the whole earth
  const ray =
    camera instanceof THREE.OrthographicCamera
      ? new THREE.Vector3(
          (ndcX * (camera.right - camera.left)) / 2,
          (ndcY * (camera.top - camera.bottom)) / 2,
          0,
        )
      : new THREE.Vector3(ndcX * (width / height), ndcY, 0)
          .multiplyScalar(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
          .setZ(-1);
  return ray.applyQuaternion(camera.quaternion);
}

/** Camera height above the ground (negative below) */
function cameraHeight({ camera, target }: GroundView): number {
  return camera.position.z - target.z;
}

/** Distance along `direction` to the ground, or infinity when it points away from it */
function groundReach(direction: THREE.Vector3, height: number): number {
  const descent = -direction.z * Math.sign(height);
  return descent > 0 ? Math.abs(height) / descent : Infinity;
}

/**
 * How to move the camera along the ground when the cursor drags from `from` to `to`, so that the
 * ground stays under the cursor however far away it is.
 */
export function groundPan(view: GroundView, from: CanvasPoint, to: CanvasPoint): THREE.Vector2 {
  const { camera, distance } = view;
  const start = unproject(view, from);
  const end = unproject(view, to);
  if (camera instanceof THREE.OrthographicCamera) {
    return new THREE.Vector2(start.x - end.x, start.y - end.y);
  }

  // At the target distance, with the screen's vertical laid along the ground
  const metersPerPixel =
    (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / view.height;
  const right = tempPoint.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const flat = new THREE.Vector2(right.x, right.y).normalize();
  const dx = (from.x - to.x) * metersPerPixel;
  const dy = (to.y - from.y) * metersPerPixel;
  const fastest = new THREE.Vector2(
    flat.x * dx - flat.y * dy,
    flat.y * dx + flat.x * dy,
  ).multiplyScalar(MAX_REACH);

  const isBelow = cameraHeight(view) < 0;
  const height =
    Math.max(Math.abs(cameraHeight(view)), MIN_PAN_HEIGHT * distance) * (isBelow ? -1 : 1);
  start.normalize();
  end.normalize();
  const startReach = groundReach(start, height);
  const endReach = groundReach(end, height);
  if (!isFinite(startReach) || !isFinite(endReach)) {
    return fastest;
  }
  const step = new THREE.Vector2(
    start.x * startReach - end.x * endReach,
    start.y * startReach - end.y * endReach,
  );
  return step.length() > fastest.length() ? fastest : step;
}

/** The ground point under the cursor that a zoom moves toward, at the height of the target */
export function groundZoomAnchor(view: GroundView, cursor: CanvasPoint): THREE.Vector3 {
  const { camera, target, distance } = view;
  const ray = unproject(view, cursor);
  if (!(camera instanceof THREE.OrthographicCamera)) {
    ray.normalize();
    ray.multiplyScalar(Math.min(groundReach(ray, cameraHeight(view)), MAX_REACH * distance));
  }
  return ray.add(camera.position).setZ(target.z);
}
