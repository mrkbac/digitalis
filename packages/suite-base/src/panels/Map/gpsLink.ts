// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite";
import { CoordinateFrame } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/CoordinateFrame";
import { Transform } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/Transform";
import { TransformTree } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/TransformTree";
import { makePose } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms/geometry";
import { samplesFromMessage } from "@digitalis/suite-base/panels/TransformTree/transforms";

import { LngLat, LocalPlane } from "./geo";
import { hasFix, normalizeFrameId, stampSecOf } from "./support";
import { ColumnStore, TrackStore } from "./track";
import { NavSatFixMsg } from "./types";

/** The GPS antenna must have moved this far (RMS distance from the middle) to show a direction. */
const MIN_SPREAD_M = 5;
/** Largest mismatch between the GPS track and the frame's, as a share of the spread. */
const MAX_MISMATCH = 0.2;
const MIN_PAIRS = 5;
/** Fixes compared per GPS topic, spread evenly over its track. */
const MAX_PAIRS = 500;
const FIX_LIMIT = 20_000;
/** A fix this far outside a frame's transforms still counts as covered by them. */
const COVERAGE_TOLERANCE_NS = 100_000_000n;
/** The same for a path, which may be planned a bit ahead of transforms that come rarely. */
const PATH_TOLERANCE_NS = 2_000_000_000n;

/** Where a flat frame lies on the Earth: its point `from`, turned by an angle, is at `to`. */
export type GpsLink = {
  plane: LocalPlane;
  from: { x: number; y: number };
  to: { east: number; north: number };
  cos: number;
  sin: number;
  /** RMS distance in meters between the fixes and where the link puts the antenna. */
  mismatch: number;
};

/** Why a frame can't be put on the map, as a sentence for the user. */
export type NoGpsLink = { problem: string };

type Pair = { x: number; y: number; lngLat: LngLat };

class FixStore extends ColumnStore<"time" | "lon" | "lat"> {
  public frameId = "";
  /** The antenna's frame changed, so no single one belongs to all fixes. */
  public hasSeveralFrames = false;

  public constructor() {
    super({ time: Float64Array, lon: Float64Array, lat: Float64Array }, FIX_LIMIT);
  }

  public push(time: number, lon: number, lat: number, frameId: string): void {
    this.hasSeveralFrames ||= this.length > 0 && frameId !== this.frameId;
    this.frameId = frameId;
    const i = this.nextRow();
    this.columns.time[i] = time;
    this.columns.lon[i] = lon;
    this.columns.lat[i] = lat;
  }
}

const secToNs = (sec: number) => BigInt(Math.round(sec * 1e9));

/** The frame and its ancestors, nearest first. */
function lineage(frame: CoordinateFrame): CoordinateFrame[] {
  const result = [frame];
  for (let parent = frame.parent(); parent; parent = parent.parent()) {
    result.push(parent);
  }
  return result;
}

/** The frames whose transforms lead from `a` to `b`, or undefined when nothing connects them. */
function framesBetween(a: CoordinateFrame, b: CoordinateFrame): CoordinateFrame[] | undefined {
  const up = lineage(a);
  const down = lineage(b);
  const shared = up.find((frame) => down.includes(frame));
  return shared && [...up.slice(0, up.indexOf(shared)), ...down.slice(0, down.indexOf(shared))];
}

const lowerScratch: [bigint, Transform] = [0n, Transform.Identity()];
const upperScratch: [bigint, Transform] = [0n, Transform.Identity()];

/** Lookups outside a moving frame's transforms return its first or last one, not where it was. */
function isCovered(
  frames: readonly CoordinateFrame[],
  time: bigint,
  tolerance = COVERAGE_TOLERANCE_NS,
): boolean {
  return frames.every(
    (frame) =>
      frame.transformsSize() === 1 ||
      frame.findClosestTransforms(lowerScratch, upperScratch, time, tolerance),
  );
}

const rms = (values: readonly number[]) =>
  Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);

/** Least-squares rotation and shift that puts the frame's points on their fixes. */
function fit(pairs: readonly Pair[]): GpsLink & { spread: number; errors: number[] } {
  const n = pairs.length;
  // The middle of the track, where the plane is closest to the ground
  const plane = new LocalPlane(pairs[Math.floor(n / 2)]!.lngLat);
  const fixes = pairs.map(({ lngLat }) => plane.fromLngLat(lngLat));
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / n;
  const x = mean(pairs.map((pair) => pair.x));
  const y = mean(pairs.map((pair) => pair.y));
  const east = mean(fixes.map((fix) => fix[0]));
  const north = mean(fixes.map((fix) => fix[1]));
  let dot = 0;
  let cross = 0;
  pairs.forEach((pair, i) => {
    const [e, no] = fixes[i]!;
    dot += (pair.x - x) * (e - east) + (pair.y - y) * (no - north);
    cross += (pair.x - x) * (no - north) - (pair.y - y) * (e - east);
  });
  const angle = Math.atan2(cross, dot);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const errors = pairs.map((pair, i) => {
    const dx = pair.x - x;
    const dy = pair.y - y;
    return Math.hypot(
      fixes[i]![0] - east - (cos * dx - sin * dy),
      fixes[i]![1] - north - (sin * dx + cos * dy),
    );
  });
  return {
    plane,
    from: { x, y },
    to: { east, north },
    cos,
    sin,
    mismatch: rms(errors),
    spread: rms(pairs.map((pair) => Math.hypot(pair.x - x, pair.y - y))),
    errors,
  };
}

export function placeOnEarth(link: GpsLink, x: number, y: number): LngLat {
  const dx = x - link.from.x;
  const dy = y - link.from.y;
  return link.plane.toLngLat(
    link.to.east + link.cos * dx - link.sin * dy,
    link.to.north + link.sin * dx + link.cos * dy,
  );
}

/**
 * Finds where the robot's frames lie on the Earth, by comparing the path of the GPS antenna's frame
 * in the transforms with its fixes. Positions and directions both come from the data: a frame's
 * axes aren't assumed to point east and north, as an odometry frame usually starts out facing
 * wherever the robot did.
 */
export class GpsLinker {
  readonly #tree = new TransformTree();
  readonly #fixes = new Map<string, FixStore>();
  readonly #links = new Map<string, GpsLink | NoGpsLink>();

  /** `problem`: why nothing can be placed, whatever the frame, e.g. as the data is unreadable. */
  public constructor(private readonly problem?: string) {
    // A link needs the whole path, however long ago the robot moved
    this.#tree.setComplete(true);
  }

  /** Reads transforms and fixes; other messages are ignored. */
  public add(events: readonly MessageEvent[]): void {
    for (const event of events) {
      for (const sample of samplesFromMessage(event.schemaName, event.message).samples) {
        const { translation: t, rotation: r } = sample;
        const isUsable =
          [t.x, t.y, t.z, r.x, r.y, r.z, r.w].every(isFinite) &&
          Math.hypot(r.x, r.y, r.z, r.w) > 0 &&
          sample.child !== sample.parent;
        if (isUsable) {
          this.#tree.addTransform(
            sample.child,
            sample.parent,
            secToNs(sample.stamp),
            new Transform([t.x, t.y, t.z], [r.x, r.y, r.z, r.w]),
          );
          this.#links.clear();
        }
      }
    }
  }

  public addFixes(events: readonly MessageEvent<NavSatFixMsg>[]): void {
    for (const event of events) {
      const { latitude, longitude, frame_id: frameId, header } = event.message;
      if (!hasFix(event)) {
        continue;
      }
      let store = this.#fixes.get(event.topic);
      if (!store) {
        store = new FixStore();
        this.#fixes.set(event.topic, store);
      }
      store.push(
        stampSecOf(event),
        longitude,
        latitude,
        normalizeFrameId(frameId ?? header?.frame_id ?? ""),
      );
      this.#links.clear();
    }
  }

  /** The link of a frame, from the GPS topic that matches it best. */
  public linkOf(frameId: string): GpsLink | NoGpsLink {
    let link = this.#links.get(frameId);
    if (!link) {
      link = this.#findLink(frameId);
      this.#links.set(frameId, link);
    }
    return link;
  }

  /**
   * Puts points of a frame at a time on the Earth. They go through the frame that all others hang
   * from, so points in a frame that moves with the robot can be placed as well.
   */
  public place(
    frameId: string,
    timeSec: number,
    points: readonly { x: number; y: number; z: number }[],
  ): { link: GpsLink; places: LngLat[] } | NoGpsLink {
    const frame = this.#tree.frame(frameId);
    // The earth-centered frame isn't flat; the one below it is
    const root = frame && lineage(frame).findLast(({ id }) => id !== "earth");
    const link = this.linkOf(root?.id ?? frameId);
    if ("problem" in link) {
      return link;
    }
    const time = secToNs(timeSec);
    const between = frame && root && framesBetween(frame, root);
    if (between && !isCovered(between, time, PATH_TOLERANCE_NS)) {
      return { problem: `The transforms from "${frameId}" to "${root.id}" are from another time` };
    }
    const pose = makePose();
    const out = makePose();
    const places: LngLat[] = [];
    for (const point of points) {
      pose.position = point;
      if (!frame || !root?.applyLocal(out, pose, frame, time)) {
        return { problem: `No transform connects "${frameId}" to "${root?.id ?? ""}"` };
      }
      places.push(placeOnEarth(link, out.position.x, out.position.y));
    }
    return { link, places };
  }

  #findLink(frameId: string): GpsLink | NoGpsLink {
    if (this.problem != undefined) {
      return { problem: this.problem };
    }
    const frame = this.#tree.frame(frameId);
    let problem = "There are no GPS fixes to place it by";
    let best: GpsLink | undefined;
    for (const [topic, fixes] of this.#fixes) {
      const result = this.#compare(frameId, frame, topic, fixes);
      if ("problem" in result) {
        ({ problem } = result);
      } else if (!best || result.mismatch < best.mismatch) {
        best = result;
      }
    }
    return best ?? { problem };
  }

  #compare(
    frameId: string,
    frame: CoordinateFrame | undefined,
    topic: string,
    fixes: FixStore,
  ): GpsLink | NoGpsLink {
    if (fixes.hasSeveralFrames) {
      return { problem: `The fixes on ${topic} change the frame of the GPS antenna` };
    }
    if (fixes.frameId === "") {
      return { problem: `The fixes on ${topic} don't name the frame of the GPS antenna` };
    }
    const antenna = this.#tree.frame(fixes.frameId);
    const between = frame && antenna && framesBetween(antenna, frame);
    if (!between) {
      return {
        problem: `No transform connects "${frameId}" to the GPS frame "${fixes.frameId}"`,
      };
    }
    const pairs: Pair[] = [];
    const origin = makePose();
    const pose = makePose();
    const { time, lon, lat } = fixes.columns;
    const step = Math.max(1, fixes.length / MAX_PAIRS);
    for (let at = 0; at < fixes.length; at += step) {
      const i = Math.floor(at);
      const ns = secToNs(time[i]!);
      if (isCovered(between, ns) && frame.applyLocal(pose, origin, antenna, ns)) {
        pairs.push({ x: pose.position.x, y: pose.position.y, lngLat: [lon[i]!, lat[i]!] });
      }
    }
    if (pairs.length < MIN_PAIRS) {
      return {
        problem: `The transforms from "${frameId}" to the GPS frame "${fixes.frameId}" and the fixes on ${topic} are from different times`,
      };
    }
    let link = fit(pairs);
    // A few wild fixes must not turn the whole track: once more without them
    const limit = 3 * link.errors.toSorted((a, b) => a - b)[Math.floor(pairs.length / 2)]!;
    const good = pairs.filter((_pair, i) => link.errors[i]! <= limit);
    if (good.length >= MIN_PAIRS && good.length < pairs.length) {
      link = fit(good);
    }
    if (link.spread < MIN_SPREAD_M) {
      return {
        problem: `The GPS frame "${fixes.frameId}" hasn't moved far enough in "${frameId}" to tell its direction`,
      };
    }
    if (link.mismatch > MAX_MISMATCH * link.spread) {
      return { problem: `The GPS track on ${topic} doesn't match the movement in "${frameId}"` };
    }
    return link;
  }
}

/** An odometry topic's track (see `readPositions`) on the Earth. */
export function placeTrack(store: TrackStore, link: GpsLink): TrackStore {
  const placed = new TrackStore(store.topic);
  for (let i = 0; i < store.length; i++) {
    placed.push(placeFix(store.message(i), link));
  }
  placed.gaps = [...store.gaps];
  return placed;
}

export function placeFix(
  event: MessageEvent<NavSatFixMsg>,
  link: GpsLink,
): MessageEvent<NavSatFixMsg> {
  const [longitude, latitude] = placeOnEarth(link, event.message.longitude, event.message.latitude);
  return { ...event, message: { longitude, latitude } };
}
