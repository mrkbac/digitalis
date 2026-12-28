// SPDX-License-Identifier: MPL-2.0

import { pushAll } from "@digitalis/den/collection";

import type { Person } from "./simulation";
import { WORLD_SIZE, type Box, type Color } from "./world";

export const IMAGE_SIZE = { width: 640, height: 400 };
/** Pixels: a wide lens of about 85 degrees. */
export const FOCAL_LENGTH = 350;

const NEAR = 0.15;
const FAR = 20;
const HAZE: Color = [0.86, 0.89, 0.93];

type Vector3 = readonly [x: number, y: number, z: number];
type Pose = { x: number; y: number; z: number; yaw: number };
type Context = OffscreenCanvasRenderingContext2D;

const css = (color: Color, light: number, haze: number) =>
  `rgb(${color
    .map((c, i) => Math.round(255 * Math.min(1, c * light * (1 - haze) + HAZE[i]! * haze)))
    .join(" ")})`;

const hazeAt = (distance: number) => Math.min(0.75, (distance / FAR) ** 1.4 * 0.8);

/** Points right, down and forward from the lens, as in an optical frame. */
function createView({ x, y, z, yaw }: Pose) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return ([px, py, pz]: Vector3): Vector3 => {
    const dx = px - x;
    const dy = py - y;
    return [dx * sin - dy * cos, z - pz, dx * cos + dy * sin];
  };
}

const project = ([x, y, z]: Vector3) => ({
  x: IMAGE_SIZE.width / 2 + (FOCAL_LENGTH * x) / z,
  y: IMAGE_SIZE.height / 2 + (FOCAL_LENGTH * y) / z,
});

/** Cuts off what lies behind the lens. */
function clipNear(polygon: readonly Vector3[]): Vector3[] {
  return polygon.flatMap((point, i) => {
    const before = polygon.at(i - 1)!;
    const result: Vector3[] = [];
    if (point[2] >= NEAR !== before[2] >= NEAR) {
      const t = (NEAR - before[2]) / (point[2] - before[2]);
      result.push([
        before[0] + (point[0] - before[0]) * t,
        before[1] + (point[1] - before[1]) * t,
        NEAR,
      ]);
    }
    if (point[2] >= NEAR) {
      result.push(point);
    }
    return result;
  });
}

function drawPolygon(context: Context, polygon: readonly Vector3[], fill: string): void {
  const points = clipNear(polygon).map(project);
  if (points.length < 3) {
    return;
  }
  context.beginPath();
  for (const { x, y } of points) {
    context.lineTo(x, y);
  }
  context.closePath();
  context.fillStyle = fill;
  context.fill();
  // The same color on the edge hides the gap between neighbors
  context.strokeStyle = fill;
  context.lineWidth = 0.6;
  context.stroke();
}

function drawFloor(context: Context, view: ReturnType<typeof createView>): void {
  const { width, height } = IMAGE_SIZE;
  const horizon = height / 2;
  const ceiling = context.createLinearGradient(0, 0, 0, horizon);
  ceiling.addColorStop(0, "#aeb7c2");
  ceiling.addColorStop(1, css(HAZE, 1, 1));
  context.fillStyle = ceiling;
  context.fillRect(0, 0, width, horizon);
  const floor = context.createLinearGradient(0, horizon, 0, height);
  floor.addColorStop(0, css(HAZE, 1, 1));
  floor.addColorStop(0.25, "#b9bfc7");
  floor.addColorStop(1, "#8f979f");
  context.fillStyle = floor;
  context.fillRect(0, horizon, width, horizon);

  // Joints of the floor slabs, and yellow lines along the middle aisles
  const line = (from: Vector3, to: Vector3, color: string, pixels: number) => {
    const points = clipNear([view(from), view(to)]).map(project);
    if (points.length >= 2) {
      context.beginPath();
      context.moveTo(points[0]!.x, points[0]!.y);
      context.lineTo(points.at(-1)!.x, points.at(-1)!.y);
      context.strokeStyle = color;
      context.lineWidth = pixels;
      context.stroke();
    }
  };
  const halfX = WORLD_SIZE.x / 2;
  const halfY = WORLD_SIZE.y / 2;
  for (let x = -halfX; x <= halfX; x += 2) {
    line([x, -halfY, 0], [x, halfY, 0], "rgb(110 118 128 / 0.35)", 1);
  }
  for (let y = -halfY; y <= halfY; y += 2) {
    line([-halfX, y, 0], [halfX, y, 0], "rgb(110 118 128 / 0.35)", 1);
  }
  for (const y of [-7, 7]) {
    line([-halfX, y, 0], [halfX, y, 0], "rgb(236 178 27 / 0.8)", 2);
  }
}

type Drawable = { distance: number; draw: () => void };

/** The faces of a box that look at the lens. */
function boxFaces(
  context: Context,
  box: Box,
  pose: Pose,
  view: (p: Vector3) => Vector3,
): Drawable[] {
  const [hx, hy, hz] = [box.size[0] / 2, box.size[1] / 2, box.size[2] / 2];
  const corner = (x: number, y: number, z: number) =>
    view([box.x + x * hx, box.y + y * hy, box.z + z * hz]);
  const faces: Drawable[] = [];
  const add = (center: Vector3, light: number, corners: Vector3[]) => {
    if (corners.every((point) => point[2] < NEAR)) {
      return;
    }
    const distance = Math.hypot(center[0] - pose.x, center[1] - pose.y, center[2] - pose.z);
    faces.push({
      distance,
      draw: () => {
        drawPolygon(context, corners, css(box.color, light, hazeAt(distance)));
      },
    });
  };
  const sideX = pose.x > box.x ? 1 : -1;
  const sideY = pose.y > box.y ? 1 : -1;
  const sideZ = pose.z > box.z ? 1 : -1;
  if (Math.abs(pose.x - box.x) > hx) {
    add([box.x + sideX * hx, box.y, box.z], 0.82, [
      corner(sideX, -1, -1),
      corner(sideX, 1, -1),
      corner(sideX, 1, 1),
      corner(sideX, -1, 1),
    ]);
  }
  if (Math.abs(pose.y - box.y) > hy) {
    add([box.x, box.y + sideY * hy, box.z], 0.94, [
      corner(-1, sideY, -1),
      corner(1, sideY, -1),
      corner(1, sideY, 1),
      corner(-1, sideY, 1),
    ]);
  }
  if (Math.abs(pose.z - box.z) > hz) {
    add([box.x, box.y, box.z + sideZ * hz], sideZ > 0 ? 1.08 : 0.55, [
      corner(-1, -1, sideZ),
      corner(1, -1, sideZ),
      corner(1, 1, sideZ),
      corner(-1, 1, sideZ),
    ]);
  }
  return faces;
}

/** A person as they look from any side: legs, a vest with a stripe, arms and a helmet. */
function drawPerson(context: Context, person: Person, base: Vector3, time: number): void {
  const [, , distance] = base;
  const scale = FOCAL_LENGTH / distance;
  const feet = project(base);
  const haze = hazeAt(distance);
  const swing = person.speed > 0 ? Math.sin(time * 7 + person.id) * 0.13 : 0;
  const limb = (x1: number, z1: number, x2: number, z2: number, width: number, color: string) => {
    context.beginPath();
    context.moveTo(feet.x + x1 * scale, feet.y - z1 * scale);
    context.lineTo(feet.x + x2 * scale, feet.y - z2 * scale);
    context.strokeStyle = color;
    context.lineWidth = width * scale;
    context.stroke();
  };
  context.lineCap = "round";
  const trousers = css([0.17, 0.22, 0.33], 1, haze);
  limb(-0.09, 0.85, -0.09 - swing, 0.06, 0.15, trousers);
  limb(0.09, 0.85, 0.09 + swing, 0.06, 0.15, trousers);
  const vest = css(person.color, 1, haze);
  limb(-0.25, 1.38, -0.29 + swing, 0.95, 0.1, vest);
  limb(0.25, 1.38, 0.29 - swing, 0.95, 0.1, vest);
  limb(0, 1.33, 0, 1, 0.38, vest);
  limb(-0.14, 1.16, 0.14, 1.16, 0.06, css([0.95, 0.96, 0.9], 1, haze));
  limb(0, 1.62, 0, 1.6, 0.22, css([0.87, 0.68, 0.54], 1, haze));
  limb(-0.03, 1.7, 0.03, 1.7, 0.2, css([0.96, 0.96, 0.96], 1, haze));
  context.lineCap = "butt";
}

/** Draws what the robot's camera sees. */
export function drawCamera(
  context: Context,
  pose: Pose,
  boxes: readonly Box[],
  people: readonly Person[],
  time: number,
): void {
  const view = createView(pose);
  drawFloor(context, view);
  const walls: Drawable[] = [];
  const things: Drawable[] = [];
  for (const box of boxes) {
    if (box.kind === "wall") {
      pushAll(walls, boxFaces(context, box, pose, view));
      continue;
    }
    const [right, , ahead] = view([box.x, box.y, box.z]);
    if (ahead > -1 && ahead < FAR && Math.abs(right) < ahead + 2) {
      pushAll(things, boxFaces(context, box, pose, view));
    }
  }
  for (const person of people) {
    const base = view([person.x, person.y, 0]);
    if (base[2] > 0.4) {
      things.push({
        distance: Math.hypot(...base),
        draw: () => {
          drawPerson(context, person, base, time);
        },
      });
    }
  }
  const farthestFirst = (a: Drawable, b: Drawable) => b.distance - a.distance;
  for (const { draw } of [...walls.sort(farthestFirst), ...things.sort(farthestFirst)]) {
    draw();
  }
}
