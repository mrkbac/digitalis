// SPDX-License-Identifier: MPL-2.0

import { toNanoSec } from "@foxglove/rostime";
import { mat4 } from "gl-matrix";

import type { FindFrameTransform, FrameTransform } from "@digitalis/message-path";
import { Immutable, MessageEvent } from "@digitalis/suite";
import {
  makePose,
  mat4Identity,
  Pose,
  Transform,
  TransformTree,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";
import { samplesFromMessage } from "@digitalis/suite-base/panels/TransformTree/transforms";
import { stampToTime } from "@digitalis/suite-base/util/time";

/** What tells the place of a message: ROS messages have a header, Foxglove's these fields */
type PlacedMessage = {
  header?: { frame_id?: unknown; stamp?: unknown };
  frame_id?: unknown;
  timestamp?: unknown;
};

const withoutSlash = (frame: string) => (frame.startsWith("/") ? frame.slice(1) : frame);

function poseOf(value: unknown): Pose {
  const pose = makePose();
  const { position, orientation } = (value ?? {}) as Partial<Pose>;
  Object.assign(pose.position, position);
  Object.assign(pose.orientation, orientation);
  return pose;
}

/** The transforms of a data source, to place messages in other frames */
export class FrameTransformTree {
  readonly #tree = new TransformTree();
  /** The last time each pair of frames had no transform between them, by both names */
  readonly #missing = new Map<string, { source: string; target: string; time: bigint }>();

  /** `isComplete`: it gets the whole history of a recording, in any order */
  public constructor({ isComplete }: { isComplete: boolean }) {
    this.#tree.setComplete(isComplete);
  }

  /** Adds the transforms in `events` */
  public add(events: Immutable<MessageEvent[]>): void {
    for (const { schemaName, message, receiveTime } of events) {
      for (const sample of samplesFromMessage(schemaName, message).samples) {
        const { translation: t, rotation: q, parent, child } = sample;
        const length = Math.hypot(q.x, q.y, q.z, q.w);
        const stamp = Math.round(sample.stamp * 1e9);
        if (!Number.isFinite(t.x + t.y + t.z + length + stamp) || length === 0) {
          continue;
        }
        this.#tree.addTransform(
          child,
          parent,
          BigInt(stamp),
          new Transform([t.x, t.y, t.z], [q.x, q.y, q.z, q.w]),
          toNanoSec(receiveTime),
        );
      }
    }
  }

  /** Whether transforms that `find` did not know are known now. Each is told once. */
  public hasFoundMissing(): boolean {
    let isFound = false;
    for (const [key, { source, target, time }] of this.#missing) {
      if (this.#transform(source, target, time, undefined)) {
        this.#missing.delete(key);
        isFound = true;
      }
    }
    return isFound;
  }

  public frames(): string[] {
    return [...this.#tree.frames().keys()].sort();
  }

  /** How to get from the frame of a message to another one, at the time in its header */
  public readonly find: FindFrameTransform = (message, frame, pose) => {
    const { header, frame_id, timestamp } = (message ?? {}) as PlacedMessage;
    const source = header?.frame_id ?? frame_id;
    const stamp = stampToTime(header?.stamp ?? timestamp);
    if (typeof source !== "string" || !stamp) {
      return undefined;
    }
    const missing = {
      source: withoutSlash(source),
      target: withoutSlash(frame),
      time: toNanoSec(stamp),
    };
    const found = this.#transform(missing.source, missing.target, missing.time, pose);
    if (!found) {
      this.#missing.set(`${missing.source}\n${missing.target}`, missing);
    }
    return found;
  };

  #transform(
    source: string,
    target: string,
    time: bigint,
    pose: unknown,
  ): FrameTransform | undefined {
    // Its own frame needs no transform
    const placed =
      source === target
        ? poseOf(pose)
        : // Both at the time of the message, so no fixed frame matters
          this.#tree.apply(makePose(), poseOf(pose), target, target, source, time, time);
    if (!placed) {
      return undefined;
    }
    const { position: p, orientation: rotation } = placed;
    const m = mat4.fromRotationTranslation(
      mat4Identity(),
      [rotation.x, rotation.y, rotation.z, rotation.w],
      [p.x, p.y, p.z],
    );
    // gl-matrix stores columns
    const rows = Array.from({ length: 12 }, (_, i) => m[(i % 4) * 4 + Math.floor(i / 4)]!);
    return { rows, rotation };
  }
}
