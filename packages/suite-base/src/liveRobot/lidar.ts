// SPDX-License-Identifier: MPL-2.0

import type { Box } from "./world";

export type Cylinder = { x: number; y: number; radius: number; height: number };
type Pose = { x: number; y: number; z: number; yaw: number };

const RINGS = 28;
const COLUMNS = 400;
const MIN_ELEVATION = (-24 * Math.PI) / 180;
const MAX_ELEVATION = (14 * Math.PI) / 180;
const MAX_RANGE = 22;
const NOISE = 0.012;

/** x, y, z and intensity as float32. */
export const POINT_STEP = 16;
const INTENSITY = { wall: 38, post: 95, beam: 120, shelf: 60, carton: 72, floor: 14, person: 88 };

/** What a ray passes on its way over the floor: from `near` to `far` it is above or in a thing. */
type Crossing = { near: number; far: number; bottom: number; top: number; intensity: number };

/** Where the ray (from the origin along dx, dy) enters and leaves a box seen from above. */
function crossBox(box: Box, x: number, y: number, dx: number, dy: number): Crossing | undefined {
  const [sx, sy, sz] = box.size;
  const ax = (box.x - sx / 2 - x) / dx;
  const bx = (box.x + sx / 2 - x) / dx;
  const ay = (box.y - sy / 2 - y) / dy;
  const by = (box.y + sy / 2 - y) / dy;
  const near = Math.max(Math.min(ax, bx), Math.min(ay, by));
  const far = Math.min(Math.max(ax, bx), Math.max(ay, by));
  if (near > far || near < 0.3 || near > MAX_RANGE) {
    return undefined;
  }
  const bottom = box.z - sz / 2;
  return { near, far, bottom, top: bottom + sz, intensity: INTENSITY[box.kind] };
}

function crossCylinder(
  { x: cx, y: cy, radius, height }: Cylinder,
  x: number,
  y: number,
  dx: number,
  dy: number,
): Crossing | undefined {
  const along = (cx - x) * dx + (cy - y) * dy;
  const aside = (cx - x) * dy - (cy - y) * dx;
  if (along < 0.3 || Math.abs(aside) >= radius) {
    return undefined;
  }
  const half = Math.sqrt(radius * radius - aside * aside);
  return {
    near: along - half,
    far: along + half,
    bottom: 0,
    top: height,
    intensity: INTENSITY.person,
  };
}

/** One turn of a spinning lidar. Points are in the sensor's frame. */
export function scan(
  sensor: Pose,
  boxes: readonly Box[],
  people: readonly Cylinder[],
  random: () => number,
): { data: Uint8Array; count: number } {
  const points = new Float32Array(RINGS * COLUMNS * 4);
  let count = 0;
  for (let column = 0; column < COLUMNS; column++) {
    const azimuth = (column / COLUMNS) * 2 * Math.PI;
    const dx = Math.cos(sensor.yaw + azimuth);
    const dy = Math.sin(sensor.yaw + azimuth);
    const crossings: Crossing[] = [];
    for (const box of boxes) {
      const crossing = crossBox(box, sensor.x, sensor.y, dx, dy);
      if (crossing) {
        crossings.push(crossing);
      }
    }
    for (const person of people) {
      const crossing = crossCylinder(person, sensor.x, sensor.y, dx, dy);
      if (crossing) {
        crossings.push(crossing);
      }
    }
    crossings.sort((a, b) => a.near - b.near);
    for (let ring = 0; ring < RINGS; ring++) {
      const slope = Math.tan(
        MIN_ELEVATION + ((MAX_ELEVATION - MIN_ELEVATION) * ring) / (RINGS - 1),
      );
      // Distances are along the floor
      let hit = slope < 0 ? -sensor.z / slope : Infinity;
      let intensity = INTENSITY.floor;
      for (const crossing of crossings) {
        if (crossing.near >= hit) {
          break;
        }
        const z = sensor.z + slope * crossing.near;
        let at = Infinity;
        if (z >= crossing.bottom && z <= crossing.top) {
          at = crossing.near;
        } else if (z > crossing.top && slope < 0) {
          at = (crossing.top - sensor.z) / slope;
        } else if (z < crossing.bottom && slope > 0) {
          at = (crossing.bottom - sensor.z) / slope;
        }
        if (at <= crossing.far && at < hit) {
          hit = at;
          ({ intensity } = crossing);
        }
      }
      if (hit > MAX_RANGE) {
        continue;
      }
      const range = hit + (random() - 0.5) * 2 * NOISE;
      points[count * 4] = Math.cos(azimuth) * range;
      points[count * 4 + 1] = Math.sin(azimuth) * range;
      points[count * 4 + 2] = slope * range;
      points[count * 4 + 3] = intensity * (0.85 + 0.3 * random());
      count++;
    }
  }
  return { data: new Uint8Array(points.buffer, 0, count * POINT_STEP).slice(), count };
}
