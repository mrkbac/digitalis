// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

export type ScreenPoint = { x: number; y: number };

const RAD2DEG = 180 / Math.PI;
/** Squared sine of the angle below which a ray runs along the axis and gives no position on it */
const PARALLEL = 1e-4;
/** A ring seen flatter than this (cosine) turns with the pointer's way along it instead */
const MIN_RING_FACING = 0.25;

/** Shortest distance from a point to a line on screen. Undefined points interrupt the line */
export function distanceToPolyline(
  point: ScreenPoint,
  line: readonly (ScreenPoint | undefined)[],
): number {
  let shortest = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (!a || !b) {
      continue;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const part =
      lengthSquared === 0
        ? 0
        : THREE.MathUtils.clamp(
            ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared,
            0,
            1,
          );
    shortest = Math.min(shortest, Math.hypot(point.x - a.x - part * dx, point.y - a.y - part * dy));
  }
  return shortest;
}

/**
 * How far along `axis` (unit length) from `origin` the pointer's ray passes closest. Undefined when
 * the ray runs along the axis, or passes it only behind the camera.
 */
export function distanceAlongAxis(
  ray: THREE.Ray,
  origin: THREE.Vector3,
  axis: THREE.Vector3,
): number | undefined {
  const cos = ray.direction.dot(axis);
  const sinSquared = 1 - cos * cos;
  if (sinSquared < PARALLEL) {
    return undefined;
  }
  const toOrigin = origin.clone().sub(ray.origin);
  const alongRay = toOrigin.dot(ray.direction);
  const alongAxis = toOrigin.dot(axis);
  if (alongRay - alongAxis * cos < 0) {
    return undefined;
  }
  return (alongRay * cos - alongAxis) / sinSquared;
}

type RingDragStart = {
  origin: THREE.Vector3;
  /** The ring turns around this, right-handed */
  axis: THREE.Vector3;
  /** From the camera to the ring */
  view: THREE.Vector3;
  ray: THREE.Ray;
  cursor: ScreenPoint;
  radius: number;
  toScreen: (position: THREE.Vector3) => ScreenPoint | undefined;
};

/** Turns pointer positions into the angle a ring was dragged by, also over several turns */
export class RingDrag {
  readonly #angleAt: (ray: THREE.Ray, cursor: ScreenPoint) => number | undefined;
  #last: number;
  #total = 0;

  public constructor(start: RingDragStart) {
    const { origin, axis, view, ray, cursor } = start;
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, origin);
    const hit = new THREE.Vector3();
    const facing = Math.abs(axis.dot(view));
    if (facing >= MIN_RING_FACING && ray.intersectPlane(plane, hit)) {
      // The ring follows the pointer around its center
      const zero = hit.clone().sub(origin).normalize();
      const quarter = axis.clone().cross(zero);
      this.#angleAt = (currentRay) => {
        const point = currentRay.intersectPlane(plane, hit)?.sub(origin);
        return point && Math.atan2(point.dot(quarter), point.dot(zero));
      };
    } else {
      this.#angleAt = tangentAngle(start);
    }
    this.#last = this.#angleAt(ray, cursor) ?? 0;
  }

  /** Degrees since the start, or undefined where the pointer is off the ring's plane */
  public update(ray: THREE.Ray, cursor: ScreenPoint): number | undefined {
    const angle = this.#angleAt(ray, cursor);
    if (angle == undefined) {
      return undefined;
    }
    // The shorter way around since the last position
    const change = angle - this.#last;
    this.#total += change - 2 * Math.PI * Math.round(change / (2 * Math.PI));
    this.#last = angle;
    return this.#total * RAD2DEG;
  }
}

/**
 * For a ring seen from its edge, a line on screen: the way along that line at the point of the ring
 * nearest to the camera, which moves with the pointer.
 */
function tangentAngle({
  origin,
  axis,
  view,
  cursor: start,
  radius,
  toScreen,
}: RingDragStart): (ray: THREE.Ray, cursor: ScreenPoint) => number {
  const toCamera = view.clone().negate();
  toCamera.addScaledVector(axis, -toCamera.dot(axis)).normalize();
  const near = origin.clone().addScaledVector(toCamera, radius);
  const tangent = axis.clone().cross(toCamera);
  const from = toScreen(near);
  const to = toScreen(near.clone().addScaledVector(tangent, radius));
  // Pixels the near side moves per radian
  const dx = from && to ? to.x - from.x : 0;
  const dy = from && to ? to.y - from.y : 0;
  const lengthSquared = dx * dx + dy * dy;
  return (_ray, cursor) =>
    lengthSquared === 0
      ? 0
      : ((cursor.x - start.x) * dx + (cursor.y - start.y) * dy) / lengthSquared;
}
