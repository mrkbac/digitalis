// SPDX-License-Identifier: MPL-2.0

import { isArrayLike, toNumber } from "./values";

type Quaternion = { x: number; y: number; z: number; w: number };

/** How to get from one frame to another */
export type FrameTransform = {
  /** The first 3 rows of a matrix, one after another */
  rows: ArrayLike<number>;
  rotation: Quaternion;
};

/**
 * How to get to `frame` from the frame of `message`, at its time, or from `pose` in that frame.
 * Undefined if unknown.
 */
export type FindFrameTransform = (
  message: unknown,
  frame: string,
  pose: unknown,
) => FrameTransform | undefined;

/** The transforms of a data source; `version` differs once more of them are known */
export type FrameTransforms = { find: FindFrameTransform; version: number };

/** The pose of the points of a `foxglove.PointCloud` in its frame */
function cloudPose(message: unknown): { position?: unknown } | undefined {
  const cloud = message as { pose?: { position?: unknown }; point_stride?: unknown } | undefined;
  return cloud?.point_stride != undefined ? cloud.pose : undefined;
}

/**
 * The frame of a `.@in("map")` while a path is evaluated. A function only gets the value before it,
 * not the message with the frame and time, so `enterMessage` sets that first.
 */
export type FrameTarget = {
  readonly frame: string;
  /** Another number for other transforms, so that a path with them differs from one before */
  readonly version: number;
  enter: (message: unknown) => void;
  /** For the points of the message, a cloud */
  ofPoints: () => FrameTransform | undefined;
  /** For a value in the message */
  ofValue: (value: unknown) => FrameTransform | undefined;
};

export function createFrameTarget(frame: string, transforms: FrameTransforms): FrameTarget {
  return new MessageFrameTarget(frame, transforms);
}

// A class, so that comparing two paths compares only the frame and version
class MessageFrameTarget implements FrameTarget {
  public readonly frame: string;
  public readonly version: number;
  readonly #find: FindFrameTransform;
  #message: unknown;
  /** What was found for the message, by pose */
  readonly #found = new Map<unknown, FrameTransform | undefined>();

  public constructor(frame: string, { find, version }: FrameTransforms) {
    this.frame = frame;
    this.version = version;
    this.#find = find;
  }

  public enter(message: unknown): void {
    this.#message = message;
    this.#found.clear();
  }

  public ofPoints(): FrameTransform | undefined {
    return this.#from(cloudPose(this.#message));
  }

  public ofValue(value: unknown): FrameTransform | undefined {
    const pose = cloudPose(this.#message);
    return this.#from(value === pose || value === pose?.position ? undefined : pose);
  }

  #from(pose: unknown): FrameTransform | undefined {
    if (!this.#found.has(pose)) {
      this.#found.set(pose, this.#find(this.#message, this.frame, pose));
    }
    return this.#found.get(pose);
  }
}

/** Evaluate `path` for `message` next, see `FrameTarget` */
export function enterMessage(
  { frameTargets }: { frameTargets?: readonly FrameTarget[] },
  message: unknown,
): void {
  if (frameTargets) {
    for (const target of frameTargets) {
      target.enter(message);
    }
  }
}

function numbersOf<K extends string>(
  value: unknown,
  names: readonly K[],
): Record<K, number> | undefined {
  if (typeof value !== "object" || value == undefined || isArrayLike(value)) {
    return undefined;
  }
  const result: Partial<Record<K, number>> = {};
  for (const name of names) {
    const number = toNumber((value as Record<string, unknown>)[name]);
    if (number == undefined) {
      return undefined;
    }
    result[name] = number;
  }
  return result as Record<K, number>;
}

const AXES = ["x", "y", "z"] as const;

/** A position, or a pose with `position` and `orientation`, in another frame */
export function valueInFrame(value: unknown, { rows, rotation: r }: FrameTransform): unknown {
  const point = numbersOf(value, AXES);
  if (point) {
    // Written out, because a cloud has many points
    const { x, y, z } = point;
    return {
      x: rows[0]! * x + rows[1]! * y + rows[2]! * z + rows[3]!,
      y: rows[4]! * x + rows[5]! * y + rows[6]! * z + rows[7]!,
      z: rows[8]! * x + rows[9]! * y + rows[10]! * z + rows[11]!,
    };
  }
  const pose = value as { position?: unknown; orientation?: unknown } | undefined;
  const position = numbersOf(pose?.position, AXES);
  const q = numbersOf(pose?.orientation, [...AXES, "w"]);
  return position && q
    ? {
        position: valueInFrame(position, { rows, rotation: r }),
        orientation: {
          x: r.w * q.x + r.x * q.w + r.y * q.z - r.z * q.y,
          y: r.w * q.y - r.x * q.z + r.y * q.w + r.z * q.x,
          z: r.w * q.z + r.x * q.y - r.y * q.x + r.z * q.w,
          w: r.w * q.w - r.x * q.x - r.y * q.y - r.z * q.z,
        },
      }
    : undefined;
}
