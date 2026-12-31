// SPDX-License-Identifier: MPL-2.0

import { floor, ivec2, min, uint, uv } from "three/tsl";
import * as THREE from "three/webgpu";

import type { RosValue } from "@digitalis/suite-base/players/types";

import { type Pose, makePose } from "../transforms/geometry";

/** The cell under the cursor on a surface whose uvs span a grid of `size` cells, as `row * columns + column` */
export function pickedCell(size: THREE.Node<"vec2">): THREE.Node<"uint"> {
  const cell = ivec2(min(floor(uv().mul(size)), size.sub(1)));
  return uint(cell.y.mul(ivec2(size).x).add(cell.x));
}

/** What is recorded for a cell, then its place, unless the recording has values with those names */
export function cellDetails(
  values: Record<string, RosValue>,
  place: Record<string, RosValue>,
): Record<string, RosValue> {
  return { ...values, ...place, ...values };
}

/** The pose of a point of a grid, in the grid's own axes; level with the grid if it has no height */
export function cellPose(x: number, y: number, z = 0): Pose {
  const pose = makePose();
  pose.position = { x, y, z: Number.isFinite(z) ? z : 0 };
  return pose;
}

/** A point given in the axes of an object with `pose`, in the axes that `pose` is in */
export function positionInFrame(pose: Pose, { position }: Pose): Record<string, RosValue> {
  const { x, y, z } = new THREE.Vector3()
    .copy(position)
    .applyQuaternion(new THREE.Quaternion().copy(pose.orientation))
    .add(pose.position);
  return { x, y, z };
}
