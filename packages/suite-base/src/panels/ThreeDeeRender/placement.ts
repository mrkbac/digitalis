// SPDX-License-Identifier: MPL-2.0

import { mat4 } from "gl-matrix";
import * as THREE from "three";

import { explainMissingTransform } from "./renderables/transforms";
import {
  AnyFrameId,
  CoordinateFrame,
  makePose,
  mat4Identity,
  Pose,
  Time,
  Transform,
  TransformTree,
} from "./transforms";
import type { Pose as MeasuredPose } from "./transforms/frameMeasurement";
import type { FrameOffset, Quat, Vec3 } from "./transforms/transformOffsets";

/** The arguments of the TransformTree.apply() call that placed an object in the last frame */
export type PoseLookup = {
  /** The object in its own frame */
  pose: Pose;
  renderFrameId: AnyFrameId;
  fixedFrameId: AnyFrameId;
  srcFrameId: string;
  dstTime: Time;
  srcTime: Time;
};

/** On an object's userData while its placement is inspected; filled when a frame places it */
type PlacementRecord = { lookup?: PoseLookup };

function recordOf(object: THREE.Object3D): PlacementRecord | undefined {
  return object.userData.placement as PlacementRecord | undefined;
}

/**
 * Called by everything that places objects, next to the lookup itself. Does nothing for objects
 * that aren't inspected.
 */
export function recordLookup(
  object: THREE.Object3D,
  pose: Readonly<Pose>,
  renderFrameId: AnyFrameId,
  fixedFrameId: AnyFrameId,
  srcFrameId: string,
  dstTime: Time,
  srcTime: Time,
): void {
  // perf-sensitive: runs for every object in every frame
  const record = recordOf(object);
  if (record) {
    record.lookup = {
      pose: { position: { ...pose.position }, orientation: { ...pose.orientation } },
      renderFrameId,
      fixedFrameId,
      srcFrameId,
      dstTime,
      srcTime,
    };
  }
}

export function isRecordingPlacement(object: THREE.Object3D): boolean {
  return recordOf(object) != undefined;
}

export type PlacementRecording = {
  /** Forgets the lookups. Called before each frame, so that hidden objects don't keep their last */
  clear: () => void;
  stop: () => void;
};

/**
 * Starts recording how `objects` are placed, or the parents that carry them (some objects are placed
 * with their parent).
 */
export function recordPlacement(...objects: THREE.Object3D[]): PlacementRecording {
  const chain = [...objects];
  for (const object of objects) {
    object.traverseAncestors((ancestor) => chain.push(ancestor));
  }
  let recorded: THREE.Object3D[] = [];
  const stop = () => {
    for (const node of recorded) {
      delete node.userData.placement;
    }
    recorded = [];
  };
  const clear = () => {
    stop();
    // Pooled objects move to other parents, and updates replace the meshes within an object: record
    // on the current ancestors of all that carried it at first
    const nodes = new Set(chain);
    for (const node of chain) {
      node.traverseAncestors((ancestor) => nodes.add(ancestor));
    }
    recorded = [...nodes];
    for (const node of recorded) {
      node.userData.placement = {} satisfies PlacementRecord;
    }
  };
  clear();
  return { clear, stop };
}

/** One recorded transform sample a link was computed from */
export type PlacementSample = { time: Time; pose: MeasuredPose };

export type PlacementLink = {
  child: string;
  parent: string;
  /** Pose of `child` in `parent` as used, offset included */
  pose: MeasuredPose;
  /** The newest sample at or before the lookup time, and the oldest at or after it */
  before?: PlacementSample;
  after?: PlacementSample;
  /** From a static transform topic or a robot model, so its age doesn't matter */
  isStatic: boolean;
  /** Manual adjustment from the layout, already part of `pose` */
  offset?: FrameOffset;
};

/** A link without a transform: none was recorded for the lookup time, or an earlier gap ended it */
export type PlacementGap = {
  child: string;
  parent: string;
  gap: "missing" | "notLookedUp";
};

/** The way from one frame to the next fixed point, looked up at one time */
export type PlacementLeg = {
  from: string;
  to: string;
  time: Time;
  /** In walking order, starting at `from`; each one leads to its child when `isDown` */
  links: ((PlacementLink | PlacementGap) & { isDown: boolean })[];
};

export type Placement = {
  lookup: PoseLookup;
  /** The object's pose in the display frame; undefined if it can't be placed */
  drawn: MeasuredPose | undefined;
  /** Object frame to fixed frame at the source time, then fixed to display frame at playback time */
  legs: PlacementLeg[];
  /** Why the object can't be placed */
  missing?: string;
};

export type PlacementChange = {
  /** Distance between the two positions */
  meters: number;
  degrees: number;
};

/** Recorded rotations may have any length; one of zeros is drawn like no rotation */
function unitQuaternion(rotation: Readonly<Quat>): Quat {
  const length = Math.hypot(...rotation);
  return length > 0 ? (rotation.map((value) => value / length) as Quat) : [0, 0, 0, 1];
}

/** How far a pose moved and turned; undefined when both are too small to show */
export function changeOf(before: MeasuredPose, after: MeasuredPose): PlacementChange | undefined {
  const meters = Math.hypot(...after.position.map((value, i) => value - before.position[i]!));
  const [a, b] = [unitQuaternion(before.rotation), unitQuaternion(after.rotation)];
  const dot = a.reduce((sum, value, i) => sum + value * b[i]!, 0);
  const degrees = (2 * Math.acos(Math.min(1, Math.abs(dot))) * 180) / Math.PI;
  return meters >= 0.0005 || degrees >= 0.005 ? { meters, degrees } : undefined;
}

/**
 * The same link, or gap, on the same way in another placement: "new" if that way didn't have it,
 * undefined if the placement never went that way.
 */
export function findSameLink(
  placement: Placement,
  leg: PlacementLeg,
  { child, parent }: PlacementLink | PlacementGap,
): PlacementLink | PlacementGap | "new" | undefined {
  const sameLeg = placement.legs.find(({ from, to }) => from === leg.from && to === leg.to);
  if (!sameLeg) {
    return undefined;
  }
  return sameLeg.links.find((link) => link.child === child && link.parent === parent) ?? "new";
}

function toMeasuredPose(transform: Transform): MeasuredPose {
  return {
    position: [...transform.position()] as Vec3,
    rotation: [...transform.rotation()] as Quat,
  };
}

export function poseToMeasured({ position: p, orientation: q }: Readonly<Pose>): MeasuredPose {
  return { position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] };
}

/**
 * Repeats a lookup through the same code that placed the object, noting every transform on the way.
 * Call it before the tree or the playback time change, i.e. on the frame's `endFrame`.
 */
export function tracePlacement(
  tree: TransformTree,
  lookup: PoseLookup,
  isStatic: (frameId: string, parentId: string, sampleTime: Time, sample: Transform) => boolean,
): Placement {
  const { pose, renderFrameId, fixedFrameId, srcFrameId, dstTime, srcTime } = lookup;
  const walks: {
    from: string;
    to: string;
    time: Time;
    isDown: boolean;
    top: CoordinateFrame;
    links: (PlacementLink | PlacementGap)[];
  }[] = [];
  const out = makePose();
  const placed = CoordinateFrame.observe(
    {
      onWalk: ({ parent, child, inverted, time }) => {
        const [from, to] = inverted ? [parent.id, child.id] : [child.id, parent.id];
        walks.push({ from, to, time, isDown: inverted, top: parent, links: [] });
      },
      onLink: (frame, [lowerTime, lower], [upperTime, upper], transform) => {
        const walk = walks.at(-1)!;
        const { offsetPosition, offsetEulerDegrees } = frame;
        const parentId = frame.parent()!.id;
        walk.links.push({
          child: frame.id,
          parent: parentId,
          pose: toMeasuredPose(transform),
          before:
            lowerTime <= walk.time ? { time: lowerTime, pose: toMeasuredPose(lower) } : undefined,
          after:
            upperTime >= walk.time ? { time: upperTime, pose: toMeasuredPose(upper) } : undefined,
          isStatic:
            isStatic(frame.id, parentId, lowerTime, lower) &&
            isStatic(frame.id, parentId, upperTime, upper),
          offset:
            offsetPosition || offsetEulerDegrees
              ? {
                  xyz: [...(offsetPosition ?? [0, 0, 0])] as Vec3,
                  rpy: [...(offsetEulerDegrees ?? [0, 0, 0])] as Vec3,
                }
              : undefined,
        });
      },
      onMissing: (missingFrame) => {
        const { top, links } = walks.at(-1)!;
        let frame = missingFrame;
        for (let parent = frame.parent(); parent && frame !== top; parent = frame.parent()) {
          links.push({
            child: frame.id,
            parent: parent.id,
            gap: frame === missingFrame ? "missing" : "notLookedUp",
          });
          frame = parent;
        }
      },
    },
    () => tree.apply(out, pose, renderFrameId, fixedFrameId, srcFrameId, dstTime, srcTime),
  );

  // A lookup walks up to a common ancestor and down from it: one leg of two walks. A walk down is
  // composed from its end, so its links come in reverse.
  const legs: PlacementLeg[] = [];
  let reachedFixed = srcFrameId === fixedFrameId;
  let leg: PlacementLeg | undefined;
  for (const { from, to, time, isDown, links } of walks) {
    if (isDown) {
      links.reverse();
    }
    if (!leg) {
      leg = { from, to, time, links: [] };
      legs.push(leg);
    }
    leg.to = to;
    leg.links.push(...links.map((link) => ({ ...link, isDown })));
    if (!reachedFixed && to === fixedFrameId) {
      reachedFixed = true;
      leg = undefined;
    }
  }

  return {
    lookup,
    drawn: placed && poseToMeasured(placed),
    legs,
    missing: placed
      ? undefined
      : (explainMissingTransform(tree, renderFrameId, fixedFrameId, srcFrameId, dstTime, srcTime) ??
        ""),
  };
}

/** The lookup that placed `object` or the parent that carries it, if it is in the scene and drawn */
export function lookupOf(object: THREE.Object3D): PoseLookup | undefined {
  let lookup: PoseLookup | undefined;
  let root = object;
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    lookup ??= recordOf(node)?.lookup;
    root = node;
  }
  // An object removed since the frame started may have a lookup
  return (root as Partial<THREE.Scene>).isScene === true ? lookup : undefined;
}

/** The same lookup for a part of the object, given the part's pose within the object */
export function lookupOfPart(lookup: PoseLookup, part: Readonly<Pose>): PoseLookup {
  const matrix = Transform.Identity().setPose(lookup.pose).matrix();
  const combined = mat4.multiply(
    mat4Identity(),
    matrix,
    Transform.Identity().setPose(part).matrix(),
  );
  const pose = makePose();
  Transform.Identity().setMatrixUnscaled(combined).toPose(pose);
  return { ...lookup, pose };
}
