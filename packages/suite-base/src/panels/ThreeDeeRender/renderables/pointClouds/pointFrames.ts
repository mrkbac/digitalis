// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import type { PointFrames } from "@digitalis/message-path";

import type { Renderer } from "../../Renderer";
import { makePose, Pose } from "../../transforms";
import type { FilterShader } from "./filterShader";

// `{@in("map").z<3}` compares the points of a scan in another frame, at the time of the scan.

/** Where a scan was, which never changes, unlike what is known of the transforms around it */
export type ScanPlace = {
  /** The message's own pose in its frame */
  pose: Pose;
  frameId: string;
  messageTime: bigint;
};

/** How to get from a scan's points to each of `names`. A frame without a transform is left out. */
export type FindFrames = (scan: ScanPlace, names: readonly string[]) => PointFrames;

/** The rows of 3 axes, each 3 factors and what is added */
export const FRAME_FLOATS = 12;
/** Beyond this (m) a float is off by more than 1 mm, so the CPU does it with doubles */
const MAX_FLOAT_OFFSET = 10_000;

const NO_FRAMES: PointFrames = new Map();
const tempPose = makePose();
const tempMatrix = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);

export function findFramesIn(
  renderer: Pick<Renderer, "transformTree" | "normalizeFrameId">,
): FindFrames {
  return ({ pose, frameId, messageTime }, names) => {
    if (names.length === 0) {
      return NO_FRAMES;
    }
    const frames = new Map<string, Float64Array>();
    for (const name of names) {
      const frame = renderer.normalizeFrameId(name);
      // Both at the time of the scan, so no fixed frame matters
      const placed = renderer.transformTree.apply(
        tempPose,
        pose,
        frame,
        frame,
        frameId,
        messageTime,
        messageTime,
      );
      if (placed) {
        const { position: p, orientation: q } = placed;
        tempMatrix.compose(
          tempPosition.set(p.x, p.y, p.z),
          tempQuaternion.set(q.x, q.y, q.z, q.w),
          UNIT_SCALE,
        );
        // three.js stores columns
        const rows = new Float64Array(tempMatrix.transpose().elements.slice(0, FRAME_FLOATS));
        frames.set(name, rows);
      }
    }
    return frames;
  };
}

export function isSameFrames(a: PointFrames, b: PointFrames): boolean {
  if (a === b) {
    return true;
  }
  if (a.size !== b.size) {
    return false;
  }
  for (const [name, rows] of a) {
    const others = b.get(name);
    if (!others) {
      return false;
    }
    for (let i = 0; i < FRAME_FLOATS; i++) {
      if (rows[i] !== others[i]) {
        return false;
      }
    }
  }
  return true;
}

/** Whether `frames` has all of `names` */
export function hasFrames(frames: PointFrames, names: readonly string[]): boolean {
  return names.every((name) => frames.has(name));
}

/** Whether a shader gets the same as the CPU from `frames` */
export function fitsShaderFrames(
  { frames: names, frameAxes }: FilterShader,
  frames: PointFrames,
): boolean {
  return (
    hasFrames(frames, names) &&
    frameAxes.every(
      ({ frame, axis }) => Math.abs(frames.get(names[frame]!)![axis * 4 + 3]!) <= MAX_FLOAT_OFFSET,
    )
  );
}

/** Writes `frames` for the shader, in the order that it numbers them */
export function writeFrames(
  { frames: names }: FilterShader,
  frames: PointFrames,
  out: Float32Array,
): void {
  for (const [i, name] of names.entries()) {
    out.set(frames.get(name)!, i * FRAME_FLOATS);
  }
}
