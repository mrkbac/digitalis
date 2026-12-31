// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import {
  parseMessagePath,
  pointFiltersMask,
  pointLayout,
  type PointFrames,
  type PointLayout,
} from "@digitalis/message-path";
import type { PickedPart } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderable";
import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { DEFAULT_POINT_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/topics";
import { makePose, Pose } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";

import { LAYER_DEFAULT, LAYER_SELECTED } from "../../layers";
import { pointStyle } from "../pointExtensionUtils";
import { DecayPointRing, type ReadScanSource } from "./DecayPointRing";
import type { DecayScan } from "./DecayScan";
import { storedFields } from "./PointMaskPass";
import { RasterPoints } from "./RasterPoints";
import { KeptSources, type ScanSource } from "./ScanSource";
import type { ShaderFields } from "./filterShader";
import { createPointFilter, isPointVisible, type PointFilter } from "./pointFilter";
import { FRAME_FLOATS } from "./pointFrames";

// Small enough to test the per-set point limit without huge arrays
vi.mock("./PointRaster", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  MAX_SET_POINTS: 4_000_000,
}));

const style = pointStyle({ ...DEFAULT_POINT_SETTINGS, visible: true });

/** Places each scan at x = its message time, so pose rows are easy to check */
const transformTree = {
  apply: (
    out: Pose,
    input: Pose,
    _r: string,
    _f: string,
    src: string,
    _dst: bigint,
    srcTime: bigint,
  ) => {
    if (src === "missing") {
      return undefined;
    }
    out.position = { x: input.position.x + Number(srcTime), y: 0, z: 0 };
    out.orientation = { ...input.orientation };
    return out;
  },
  frames: () => new Map(),
  isComplete: () => false,
  version: 0,
} as unknown as Renderer["transformTree"];

function makeRing(limits = { maxEntries: 100, maxPoints: 1000 }) {
  const ring = new DecayPointRing("/points", style, limits);
  const points = ring.points();
  return {
    ring,
    points,
    slots: () => {
      const words = points.slotAttribute()!.array as Uint32Array;
      return Array.from(new Uint16Array(words.buffer, words.byteOffset, ring.capacity()));
    },
    positions: () => Array.from(points.positionAttribute().array),
    poseRow: (slot: number) => Array.from(points.poses()!.slice(slot * 12, slot * 12 + 12)),
  };
}

/** The top 3 rows of an affine matrix, as the pose texture stores them */
function rows(m: THREE.Matrix4): number[] {
  return [0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => m.elements[c * 4 + r]!));
}

/** A scan of `count` points whose x coordinates are `value` */
function scan(count: number, value: number) {
  return {
    positions: new Float32Array(count * 3).map((_, i) => (i % 3 === 0 ? value : 0)),
    colors: new Uint8Array(count * 4).fill(value),
  };
}

function pts(count: number): [Float32Array, Uint8Array] {
  const { positions, colors } = scan(count, 0);
  return [positions, colors];
}

function push(ring: DecayPointRing, time: bigint, count: number, frameId = "lidar") {
  const { positions, colors } = scan(count, Number(time));
  ring.push({ receiveTime: time, messageTime: time, frameId, pose: makePose() }, positions, colors);
}

describe("DecayPointRing", () => {
  it("writes scans back to back with their slot on every point", () => {
    const { ring, slots, positions } = makeRing();
    push(ring, 1n, 2);
    push(ring, 2n, 3);

    expect(ring.scanCount()).toBe(2);
    expect(ring.pointCount()).toBe(5);
    expect(slots().slice(0, 5)).toEqual([0, 0, 1, 1, 1]);
    expect(
      positions()
        .filter((_, i) => i % 3 === 0)
        .slice(0, 5),
    ).toEqual([1, 1, 2, 2, 2]);

    ring.updatePoses(transformTree, 0n, "map", "map");
    expect(ring.drawCount()).toBe(5);
    expect(ring.visible).toBe(true);
  });

  it("repaints existing scans and restores the layer colors when the camera is removed", () => {
    const { ring, points } = makeRing();
    const { positions, colors } = scan(1, 20);
    ring.push(
      { receiveTime: 1n, messageTime: 1n, frameId: "lidar", pose: makePose() },
      positions,
      colors,
      Uint8Array.of(10, 10, 10, 10),
    );
    push(ring, 2n, 1);
    const bytes = () => {
      const rgba = points.colorAttribute().array as Uint32Array;
      return Array.from(new Uint8Array(rgba.buffer, rgba.byteOffset, 8));
    };

    ring.recolor((entry, _xyz, rgba) => {
      rgba[0] = Number(entry.messageTime) + 100;
    });
    expect(bytes()).toEqual([101, 10, 10, 10, 102, 2, 2, 2]);
    expect(ring.pointCount()).toBe(2);

    ring.recolor();
    expect(bytes()).toEqual([10, 10, 10, 10, 2, 2, 2, 2]);
  });

  it("applies the hide fallback to existing scans without repainting them", () => {
    const { ring, points } = makeRing();
    const { positions, colors } = scan(2, 20);
    ring.push(
      { receiveTime: 1n, messageTime: 1n, frameId: "lidar", pose: makePose() },
      positions,
      colors,
      Uint8Array.of(10, 10, 10, 100, 30, 30, 30, 200),
      Uint8Array.of(1, 0),
    );
    push(ring, 2n, 1);
    const bytes = () => {
      const rgba = points.colorAttribute().array as Uint32Array;
      return Array.from(new Uint8Array(rgba.buffer, rgba.byteOffset, 12));
    };

    ring.updateCameraFallback({ hide: true });
    expect(bytes()).toEqual([20, 20, 20, 100, 20, 20, 20, 0, 2, 2, 2, 0]);
    ring.updateCameraFallback({ hide: false });
    expect(bytes()).toEqual([20, 20, 20, 100, 20, 20, 20, 200, 2, 2, 2, 2]);
  });

  it("preserves the appearance and backup colors when the ring color encoding changes", () => {
    const { ring, points } = makeRing();
    ring.push(
      { receiveTime: 1n, messageTime: 1n, frameId: "lidar", pose: makePose() },
      Float32Array.of(1, 2, 3),
      Uint8Array.of(55, 0, 0, 180),
      Uint8Array.of(0, 55, 0, 180),
    );
    const bytes = () => {
      const rgba = points.colorAttribute().array as Uint32Array;
      return Array.from(new Uint8Array(rgba.buffer, rgba.byteOffset, 4));
    };
    ring.setStyle({ ...style, encoding: "srgb" }, { preserveColors: true });
    expect(bytes()).toEqual([128, 0, 0, 180]);
    ring.recolor();
    expect(bytes()).toEqual([0, 128, 0, 180]);
  });

  it("keeps distinct records with the same times apart by their content", () => {
    const { ring } = makeRing();
    const info = { receiveTime: 1n, messageTime: 1n, frameId: "lidar", pose: makePose() };
    const first = scan(2, 10);
    const second = scan(2, 20);
    ring.push(info, first.positions, first.colors); // e.g. two segments of one sweep
    ring.push(info, second.positions, second.colors);
    ring.push(info, second.positions, second.colors); // the second one again

    expect(ring.scanCount()).toBe(2);
    expect(ring.holds(1n, 1n, second.positions, second.colors)).toBe(true);
    expect(ring.holds(1n, 1n, scan(2, 30).positions, scan(2, 30).colors)).toBe(false);
  });

  it("places scans older than the newest in age order and skips ones it already has", () => {
    const { ring } = makeRing();
    push(ring, 5n, 1); // e.g. the latest scan before the seek read's older ones arrive
    push(ring, 2n, 1);
    push(ring, 3n, 1);
    push(ring, 3n, 1);

    expect(ring.scanCount()).toBe(3);
    expect(ring.oldestReceiveTime()).toBe(2n);
    // A different scan received at the same time is kept
    ring.push({ receiveTime: 3n, messageTime: 99n, frameId: "lidar", pose: makePose() }, ...pts(1));
    expect(ring.scanCount()).toBe(4);
    ring.expire(4n);
    expect(ring.scanCount()).toBe(1);
    expect(ring.oldestReceiveTime()).toBe(5n);
  });

  it("hides expired scans", () => {
    const { ring, slots } = makeRing();
    push(ring, 1n, 4);
    push(ring, 2n, 4);
    push(ring, 3n, 4);

    ring.expire(3n);

    expect(ring.scanCount()).toBe(1);
    expect(ring.pointCount()).toBe(4);
    const hidden = 100; // maxEntries
    expect(slots().slice(0, 8)).toEqual(Array(8).fill(hidden));
    expect(ring.budgetEvictedUntil()).toBeUndefined();
  });

  it("reuses space freed by expired scans before growing", () => {
    const { ring, positions } = makeRing();
    push(ring, 1n, 4); // capacity grows to 16
    push(ring, 2n, 4);
    push(ring, 3n, 4);
    ring.expire(3n);

    push(ring, 4n, 4); // fits after the newest scan
    push(ring, 5n, 4); // wraps into the expired space

    expect(positions()).toHaveLength(16 * 3);
    expect(positions()[0]).toBe(5);
  });

  it("uses a free gap between scans instead of evicting a live one", () => {
    const { ring, positions } = makeRing({ maxEntries: 100, maxPoints: 10 });
    push(ring, 1n, 4); // [0, 4), capacity 10
    push(ring, 2n, 4); // [4, 8)
    ring.expire(2n);
    push(ring, 3n, 3); // wraps to [0, 3)

    push(ring, 4n, 2); // only [8, 10) is free

    expect(ring.scanCount()).toBe(3);
    expect(ring.budgetEvictedUntil()).toBeUndefined();
    expect(positions()[8 * 3]).toBe(4);
  });

  it("thins every other scan at the point budget, keeping the newest, and packs the rest", () => {
    const { ring, positions } = makeRing({ maxEntries: 100, maxPoints: 10 });
    push(ring, 1n, 4);
    push(ring, 2n, 4);
    push(ring, 3n, 4);

    expect(ring.pointCount()).toBe(8);
    expect(ring.oldestReceiveTime()).toBe(2n);
    expect(ring.stride()).toBe(2);
    expect(ring.budgetEvictedUntil()).toBeUndefined();
    expect(positions()[0]).toBe(2);
    expect(positions()[4 * 3]).toBe(3);
  });

  it("keeps the whole window at a lower density when out of slots", () => {
    const { ring } = makeRing({ maxEntries: 4, maxPoints: 1000 });
    for (let i = 1; i <= 16; i++) {
      push(ring, BigInt(i), 1);
    }

    // Dropping the oldest would keep only 13-16
    expect(ring.scanCount()).toBe(4);
    expect(ring.oldestReceiveTime()).toBe(4n);
    expect(ring.stride()).toBe(4);
    expect(ring.budgetEvictedUntil()).toBeUndefined();
  });

  it("keeps 1 in `stride` new scans, and goes back to every scan once there is room", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 10 });
    for (let i = 1; i <= 3; i++) {
      push(ring, BigInt(i), 4);
    }
    expect(ring.stride()).toBe(2);
    push(ring, 4n, 1); // skipped
    push(ring, 5n, 1);
    expect(ring.scanCount()).toBe(3);

    ring.expire(5n); // e.g. the decay time was lowered: 1 point left
    ring.enforceLimits({ maxPoints: 10, reservePoints: 0 });
    expect(ring.stride()).toBe(1);
    push(ring, 6n, 1);
    push(ring, 7n, 1);
    expect(ring.scanCount()).toBe(3);
  });

  it("takes another page past one point set's size, without thinning", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 100_000_000 });
    for (let i = 1; i <= 5; i++) {
      push(ring, BigInt(i), 1_000_000); // a page stops at 4M points (mocked set size)
    }

    expect(ring.stride()).toBe(1);
    expect(ring.scanCount()).toBe(5);
    expect(ring.pages().map((points) => points.capacity())).toEqual([4_000_000, 1_000_000]);
  });

  it("empties without thinning when the latest scan alone exceeds the budget", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 10 });
    for (let i = 1; i <= 4; i++) {
      push(ring, BigInt(i), 1);
    }

    ring.enforceLimits({ maxPoints: 10, reservePoints: 50 });

    expect(ring.scanCount()).toBe(0);
    expect(ring.stride()).toBe(1);
  });

  it("recomputes no pose rows until the transforms change, then rechecks them", () => {
    const { ring, points } = makeRing();
    push(ring, 1n, 1);
    push(ring, 2n, 1);
    const tree = {
      apply: (...args: Parameters<Renderer["transformTree"]["apply"]>) =>
        transformTree.apply(...args),
      frames: () => new Map(),
      isComplete: () => false,
      version: 1,
    } as unknown as Renderer["transformTree"];
    const apply = vi.spyOn(tree, "apply");
    ring.updatePoses(tree, 0n, "map", "map");
    points.poseAttribute()!.clearUpdateRanges();
    apply.mockClear();

    ring.updatePoses(tree, 0n, "map", "map");
    expect(apply).toHaveBeenCalledTimes(1); // render <- fixed only
    expect(points.poseAttribute()!.updateRanges).toEqual([]);

    (tree as { version: number }).version = 2;
    ring.updatePoses(tree, 0n, "map", "map");
    expect(apply).toHaveBeenCalledTimes(1 + 2 + 1);
    expect(points.poseAttribute()!.updateRanges).toEqual([{ start: 0, count: 2 * 12 }]);
  });

  it("places the whole ring by the render frame's transform", () => {
    const { ring, poseRow } = makeRing();
    push(ring, 10n, 1);
    push(ring, 20n, 1);
    ring.updatePoses(transformTree, 5n, "map", "odom"); // render <- fixed: x + 5

    // Rows are relative to the first placed scan (the newest) in the fixed frame
    expect(poseRow(1)).toEqual(rows(new THREE.Matrix4()));
    expect(poseRow(0)).toEqual(rows(new THREE.Matrix4().makeTranslation(-10, 0, 0)));
    expect(ring.position.x).toBe(25);
  });

  it("halves the stride at most once until the window was refilled at the new rate", () => {
    const { ring } = makeRing({ maxEntries: 4, maxPoints: 1000 });
    for (let i = 1; i <= 16; i++) {
      push(ring, BigInt(i), 1);
    }
    expect(ring.stride()).toBe(4);
    ring.expire(13n); // e.g. a shorter decay time: 1 scan left, taken at the current rate
    ring.enforceLimits({ maxPoints: 1000, reservePoints: 0 });
    expect(ring.stride()).toBe(2);

    for (let i = 0; i < 10; i++) {
      ring.enforceLimits({ maxPoints: 1000, reservePoints: 0 });
    }
    expect(ring.stride()).toBe(2); // the kept scan was taken at 1 in 4
  });

  it("drops a scan holding over half the points instead of thinning around it", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 20 });
    push(ring, 1n, 1);
    push(ring, 2n, 1);
    push(ring, 3n, 1);
    push(ring, 4n, 12); // the newest, which thinning always keeps

    ring.enforceLimits({ maxPoints: 20, reservePoints: 8 });

    expect(ring.pointCount()).toBe(3);
    expect(ring.stride()).toBe(1);
    expect(ring.budgetEvictedUntil()).toBe(4n); // reported as history lost to the budget
  });

  it("recomputes rows when the tree changes or a complete tree's playback time moves", () => {
    const { ring } = makeRing();
    push(ring, 1n, 1);
    let complete = false;
    const apply = vi.fn((...args: Parameters<Renderer["transformTree"]["apply"]>) =>
      transformTree.apply(...args),
    );
    const tree = {
      apply,
      isComplete: () => complete,
      version: 1,
    } as unknown as Renderer["transformTree"] & { version: number };
    ring.updatePoses(tree, 0n, "map", "map");
    const placements = () => apply.mock.calls.filter(([, , , , src]) => src === "lidar").length;
    expect(placements()).toBe(1);
    ring.updatePoses(tree, 0n, "map", "map");
    expect(placements()).toBe(1);

    tree.version++; // e.g. a new transform, or a frame offset edited in the settings
    ring.updatePoses(tree, 0n, "map", "map");
    expect(placements()).toBe(2);

    ring.updatePoses(tree, 5n, "map", "map"); // time moves, but the tree shows everything
    expect(placements()).toBe(2);
    complete = true; // a preloaded tree shows only transforms received by the playback time
    ring.updatePoses(tree, 6n, "map", "map");
    expect(placements()).toBe(3);
  });

  it("places every scan over a few redraws, without scans missing a transform holding them back", () => {
    const { ring, poseRow } = makeRing({ maxEntries: 1000, maxPoints: 10_000 });
    ring.updatePoses(transformTree, 0n, "map", "map"); // a first frame places everything at once
    for (let i = 1; i <= 60; i++) {
      push(ring, BigInt(i), 1);
    }
    for (let i = 61; i <= 210; i++) {
      push(ring, BigInt(i), 1, "missing"); // the newest, so they are tried first
    }

    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 2));
    expect(ring.updatePoses(transformTree, 0n, "map", "map")?.frameId).toBe("missing");
    clock.mockRestore();
    expect(ring.posesPending()).toBe(true); // the per-frame budget ran out
    ring.updatePoses(transformTree, 0n, "map", "map");

    expect(ring.posesPending()).toBe(false);
    for (let slot = 0; slot < 60; slot++) {
      expect(poseRow(slot)).not.toEqual(Array(12).fill(0));
    }
    expect(ring.updatePoses(transformTree, 0n, "map", "map")?.frameId).toBe("missing");
  });

  it("places many new scans in one frame while that is quick", () => {
    const { ring } = makeRing({ maxEntries: 1000, maxPoints: 10_000 });
    ring.updatePoses(transformTree, 0n, "map", "map");
    for (let i = 1; i <= 900; i++) {
      push(ring, BigInt(i), 1);
    }
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    ring.updatePoses(transformTree, 0n, "map", "map");
    clock.mockRestore();
    expect(ring.posesPending()).toBe(false);
  });

  it("adds and drops tens of thousands of scans at once without a long pause", () => {
    const scans = 60_000;
    const { ring } = makeRing({ maxEntries: 65_535, maxPoints: 1_000_000 });
    const start = performance.now();
    push(ring, 1n, 1);
    push(ring, BigInt(scans), 1); // played while the scans in between are read
    for (let i = 2; i < scans; i++) {
      push(ring, BigInt(i), 1);
    }
    expect(ring.scanCount()).toBe(scans);
    ring.expire(BigInt(scans - 10));
    expect(ring.scanCount()).toBe(11);
    // Under half a second here; tens of seconds if each scan goes through all others
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it("never writes a scan over another one, in whatever order they come and go", () => {
    const { ring, positions, slots } = makeRing({ maxEntries: 40, maxPoints: 300 });
    let seed = 5;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    const counts = new Map<number, number>();
    for (let step = 1; step <= 2000; step++) {
      const time = step + random(20);
      if (!counts.has(time)) {
        const count = 1 + random(12);
        counts.set(time, count);
        push(ring, BigInt(time), count);
      }
      if (random(5) === 0) {
        ring.expire(BigInt(Math.max(0, step - random(60))));
      }
      const xs = positions().filter((_, i) => i % 3 === 0);
      const shown = new Map<number, number>();
      const timeOfSlot = new Map<number, number>();
      let isMixed = false;
      slots().forEach((slot, i) => {
        if (slot !== 40) {
          const x = xs[i]!;
          shown.set(x, (shown.get(x) ?? 0) + 1);
          isMixed ||= (timeOfSlot.get(slot) ?? x) !== x;
          timeOfSlot.set(slot, x);
        }
      });
      expect(isMixed).toBe(false);
      expect(shown.size).toBe(ring.scanCount());
      expect([...shown].every(([x, count]) => counts.get(x) === count)).toBe(true);
      expect(ring.drawCount()).toBeLessThanOrEqual(ring.capacity());
    }
  });

  it("corrects the newest outdated rows first, and retries only a few scans missing a transform", () => {
    const { ring } = makeRing({ maxEntries: 1000, maxPoints: 10_000 });
    const apply = vi.fn((...args: Parameters<Renderer["transformTree"]["apply"]>) =>
      transformTree.apply(...args),
    );
    const tree = {
      apply,
      isComplete: () => false,
      version: 1,
    } as unknown as Renderer["transformTree"] & {
      version: number;
    };
    ring.updatePoses(tree, 0n, "map", "map");
    for (let i = 1; i <= 300; i++) {
      push(ring, BigInt(i), 1, i <= 200 ? "missing" : "lidar");
    }
    for (let frame = 0; frame < 3; frame++) {
      ring.updatePoses(tree, 0n, "map", "map"); // every scan tried once
    }
    expect(ring.posesPending()).toBe(false);
    apply.mockClear();

    tree.version++; // every row outdated, every missing scan worth a retry
    ring.updatePoses(tree, 0n, "map", "map");

    const times = apply.mock.calls.slice(0, -1).map(([, , , , src, , time]) => [src, time]);
    expect(times.filter(([src]) => src === "missing")).toHaveLength(16);
    // The newest placed scan is rechecked in this frame
    expect(times).toContainEqual(["lidar", 300n]);
  });

  it("rebases the rows once the scans are far from their origin", () => {
    const { ring, poseRow } = makeRing();
    push(ring, 1n, 1);
    ring.updatePoses(transformTree, 0n, "map", "map");
    push(ring, 5000n, 1); // placed at x = 5000, 5 km away

    ring.updatePoses(transformTree, 0n, "map", "map");
    ring.updatePoses(transformTree, 0n, "map", "map");

    // Relative to the newest scan again, so float32 rows stay small
    expect(ring.position.x).toBe(5000);
    expect(poseRow(1)).toEqual(rows(new THREE.Matrix4()));

    // The older scan, still 5 km from the new origin, doesn't trigger another rebase
    const apply = vi.fn((...args: Parameters<Renderer["transformTree"]["apply"]>) =>
      transformTree.apply(...args),
    );
    const tree = {
      apply,
      isComplete: () => false,
      version: 0,
    } as unknown as Renderer["transformTree"];
    ring.updatePoses(tree, 0n, "map", "map");
    expect(apply).toHaveBeenCalledTimes(1); // render <- fixed only
  });

  it("thins at most once per push, also when it already thinned for a slot", () => {
    const { ring } = makeRing({ maxEntries: 4, maxPoints: 8 });
    for (let i = 1; i <= 4; i++) {
      push(ring, BigInt(i), 2); // every slot and point in use
    }

    push(ring, 5n, 4); // out of slots, and short of space after that thinning

    expect(ring.stride()).toBe(2);
  });

  it("packs instead of dropping a scan when thinning wouldn't free enough", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 100 });
    push(ring, 1n, 60); // [0, 60), buffers at the 100-point budget
    push(ring, 2n, 30); // [60, 90)
    ring.expire(2n); // frees [0, 60)
    push(ring, 3n, 2); // [90, 92)
    push(ring, 4n, 50); // [0, 50); free: [50, 60) and [92, 100)

    push(ring, 5n, 12); // no free range fits, but 94 points fit once packed

    expect(ring.pointCount()).toBe(94);
    expect(ring.scanCount()).toBe(4);
    expect(ring.budgetEvictedUntil()).toBeUndefined();
  });

  it("keeps reporting a scan still missing a transform while its retry waits its turn", () => {
    const { ring } = makeRing({ maxEntries: 1000, maxPoints: 10_000 });
    const tree = {
      apply: (...args: Parameters<Renderer["transformTree"]["apply"]>) =>
        transformTree.apply(...args),
      isComplete: () => false,
      version: 1,
    } as unknown as Renderer["transformTree"] & { version: number };
    ring.updatePoses(tree, 0n, "map", "map");
    for (let i = 1; i <= 40; i++) {
      push(ring, BigInt(i), 1, "missing");
    }
    ring.updatePoses(tree, 0n, "map", "map");

    for (let frame = 0; frame < 5; frame++) {
      tree.version++;
      expect(ring.updatePoses(tree, 0n, "map", "map")?.frameId).toBe("missing");
    }
  });

  it("remembers the newest scan dropped for the budget, whatever the order of drops", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 20 });
    push(ring, 1n, 1);
    push(ring, 2n, 1);
    push(ring, 3n, 1);
    push(ring, 4n, 12);
    ring.enforceLimits({ maxPoints: 20, reservePoints: 8 }); // drops the 12-point scan (4n)
    expect(ring.budgetEvictedUntil()).toBe(4n);

    ring.enforceLimits({ maxPoints: 20, reservePoints: 30 }); // then the oldest ones

    expect(ring.scanCount()).toBe(0);
    expect(ring.budgetEvictedUntil()).toBe(4n);
  });

  it("retries scans missing a transform in turns", () => {
    const { ring } = makeRing({ maxEntries: 1000, maxPoints: 10_000 });
    const apply = vi.fn((...args: Parameters<Renderer["transformTree"]["apply"]>) =>
      transformTree.apply(...args),
    );
    const tree = {
      apply,
      isComplete: () => false,
      version: 1,
    } as unknown as Renderer["transformTree"] & {
      version: number;
    };
    ring.updatePoses(tree, 0n, "map", "map");
    for (let i = 1; i <= 40; i++) {
      push(ring, BigInt(i), 1, "missing");
    }
    ring.updatePoses(tree, 0n, "map", "map"); // all tried once
    apply.mockClear();

    for (let frame = 0; frame < 3; frame++) {
      tree.version++; // e.g. live transforms keep arriving
      ring.updatePoses(tree, 0n, "map", "map");
    }

    const retried = new Set(
      apply.mock.calls.map(([, , , , src, , time]) => `${String(src)} ${time}`),
    );
    retried.delete("map 0"); // render <- fixed
    expect(retried.size).toBe(40); // 3 x 16 retries reach every scan, not the 16 newest again
  });

  it("thins at most once while making room for one scan", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 16 });
    for (let i = 1; i <= 8; i++) {
      push(ring, BigInt(i), 2); // fills the 16-point buffers
    }
    expect(ring.stride()).toBe(1);

    push(ring, 9n, 12); // needs far more than one thinning frees

    expect(ring.stride()).toBe(2);
  });

  it("names the fixed frame when the render frame can't be placed in it", () => {
    const { ring } = makeRing();
    push(ring, 1n, 1);
    const tree = {
      apply: (out: Pose, input: Pose, _r: string, _f: string, src: string, ...rest: bigint[]) =>
        src === "odom"
          ? undefined
          : transformTree.apply(out, input, _r, _f, src, rest[0]!, rest[1]!),
      isComplete: () => false,
      version: 0,
    } as unknown as Renderer["transformTree"];

    expect(ring.updatePoses(tree, 0n, "map", "odom")).toEqual({ frameId: "odom", messageTime: 0n });
  });

  it("frees only about as much as the budget needs", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 20 });
    push(ring, 1n, 1);
    push(ring, 2n, 1);
    push(ring, 3n, 1);
    push(ring, 4n, 10);

    ring.enforceLimits({ maxPoints: 20, reservePoints: 8 }); // 1 point over

    expect(ring.pointCount()).toBe(11); // two 1-point scans thinned, the 10-point scan kept
    expect(ring.budgetEvictedUntil()).toBeUndefined();
  });

  it("uploads only the poses of slots in use", () => {
    const { ring, points } = makeRing();
    push(ring, 1n, 1);
    push(ring, 2n, 1);
    points.poseAttribute()!.clearUpdateRanges();

    ring.updatePoses(transformTree, 0n, "map", "map");

    expect(points.poseAttribute()!.updateRanges).toEqual([{ start: 0, count: 2 * 12 }]);
  });

  it("keeps a single scan larger than the budget", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 10 });
    push(ring, 1n, 25);
    expect(ring.pointCount()).toBe(25);
  });

  it("enforces the point budget on live points, not buffer size", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 10 });
    push(ring, 1n, 15); // buffers grow to 15
    ring.expire(2n);
    push(ring, 2n, 6);
    push(ring, 3n, 6); // fits in the buffers, but 12 points exceed the budget

    ring.enforceLimits({ maxPoints: 10, reservePoints: 0 });

    expect(ring.pointCount()).toBe(6);
    expect(ring.oldestReceiveTime()).toBe(3n);
    expect(ring.stride()).toBe(2);
  });

  it("reserves room for the latest scan, and empties when the latest alone fills the budget", () => {
    const { ring } = makeRing({ maxEntries: 3, maxPoints: 10 });
    push(ring, 1n, 3);
    push(ring, 2n, 3);

    ring.enforceLimits({ maxPoints: 10, reservePoints: 5 }); // 3 + 3 + 5 > 10
    expect(ring.oldestReceiveTime()).toBe(2n);
    expect(ring.budgetEvictedUntil()).toBeUndefined();

    ring.enforceLimits({ maxPoints: 10, reservePoints: 50 }); // the latest alone exceeds the budget
    expect(ring.scanCount()).toBe(0);
    expect(ring.budgetEvictedUntil()).toBe(2n);
  });

  it("walks one range covering every live scan, free gaps hidden by their slot", () => {
    const { ring, slots } = makeRing({ maxEntries: 100, maxPoints: 10 });
    push(ring, 1n, 6); // [0, 6)
    push(ring, 2n, 1); // [6, 7)
    ring.expire(2n);
    push(ring, 3n, 4); // wraps to [0, 4); [4, 6) is free

    ring.updatePoses(transformTree, 0n, "map", "map");

    expect(ring.drawCount()).toBe(7);
    // The third scan reuses the expired scan's slot 0; slot 100 is the hidden slot
    expect(slots().slice(0, 7)).toEqual([0, 0, 0, 0, 100, 100, 1]);
  });

  it("queues partial uploads, and one full upload once too many piled up", () => {
    const { ring, points } = makeRing({ maxEntries: 1000, maxPoints: 1000 });
    push(ring, 0n, 200); // sizes the buffers for everything below
    const position = points.positionAttribute();
    position.clearUpdateRanges();

    push(ring, 1n, 1);
    expect(position.updateRanges).toHaveLength(1);

    // e.g. while nothing is drawn (a hidden tab)
    for (let i = 2; i <= 66; i++) {
      push(ring, BigInt(i), 1);
    }
    // The full upload stays queued ahead of later edits instead of being replaced by them
    expect(position.updateRanges[0]).toEqual({ start: 0, count: position.array.length });
    expect(position.updateRanges).toHaveLength(2);
    for (let i = 67; i <= 100; i++) {
      push(ring, BigInt(i), 1);
    }
    expect(points.positionAttribute()).toBe(position); // no regrow
    expect(position.updateRanges.length).toBeLessThanOrEqual(64);
    expect(position.version).toBeGreaterThan(0);
  });

  it("grows the buffers by at most 1.5x what the scans need", () => {
    const { ring, positions } = makeRing({ maxEntries: 100, maxPoints: 1_000_000 });
    for (let i = 1; i <= 10; i++) {
      push(ring, BigInt(i), 100);
    }

    expect(ring.pointCount()).toBe(1000);
    expect(positions().length / 3).toBeLessThanOrEqual(1500);
  });

  it("shrinks the buffers once the history needs far less, keeping the live scans", () => {
    const { ring, points } = makeRing({ maxEntries: 100, maxPoints: 5_000_000 });
    push(ring, 1n, 1_000_000);
    push(ring, 2n, 1_000_000);
    push(ring, 3n, 1_000_000);
    push(ring, 4n, 10_000);
    expect(ring.capacity()).toBeGreaterThanOrEqual(3_010_000);

    ring.expire(4n); // e.g. the decay time was lowered

    expect(ring.pointCount()).toBe(10_000);
    expect(ring.capacity()).toBe(15_000);
    expect(points.positionAttribute().array.length).toBe(45_000);
    expect(Array.from(points.positionAttribute().array.subarray(0, 3))).toEqual([4, 0, 0]);
    ring.updatePoses(transformTree, 0n, "map", "map");
    expect(ring.drawCount()).toBe(10_000);
  });

  it("lets no page grow larger than a point set can hold, and skips scans that can't fit at all", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 70_000_000 });
    const pushZeros = (time: bigint, count: number) => {
      ring.push(
        {
          receiveTime: time,
          messageTime: time,
          frameId: "lidar",
          pose: makePose(),
        },
        new Float32Array(count * 3),
        new Uint8Array(count * 4),
      );
    };

    pushZeros(1n, 3_000_000); // growth would ask for 6M points
    pushZeros(2n, 5_000_000);
    pushZeros(3n, 1);

    expect(ring.capacity()).toBe(4_000_000);
    expect(ring.scanCount()).toBe(2);
  });

  it("applies a lowered point budget at runtime", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 1000 });
    push(ring, 1n, 100);
    push(ring, 2n, 100);
    push(ring, 3n, 100);

    ring.enforceLimits({ maxPoints: 150, reservePoints: 0 }); // the setting was lowered

    expect(ring.pointCount()).toBe(100);
    expect(ring.oldestReceiveTime()).toBe(3n);
    expect(ring.stride()).toBe(4);
  });

  it("bounds live scans where the shader draws them", () => {
    const { ring, points } = makeRing();
    push(ring, 10n, 1); // local x = 10, placed at x = 10 + 10
    push(ring, 20n, 1, "missing");
    ring.updatePoses(transformTree, 0n, "map", "map");

    const box = new THREE.Box3();
    (points.userData.computeBounds as (box: THREE.Box3) => void)(box);
    box.applyMatrix4(new THREE.Matrix4().makeTranslation(ring.position));

    expect(box.min.x).toBe(20);
    expect(box.max.x).toBe(20);
    expect(ring.drawCount()).toBe(2);
  });

  it("poses each scan relative to the newest scan's origin and hides scans without a transform", () => {
    const { ring, poseRow } = makeRing();
    push(ring, 10n, 1);
    push(ring, 20n, 1, "missing");
    push(ring, 30n, 1);

    expect(ring.updatePoses(transformTree, 0n, "map", "map")).toEqual({
      frameId: "missing",
      messageTime: 20n,
    });
    // Origin is the newest resolved scan; its own matrix is the identity
    expect(ring.position.x).toBe(30);
    expect(poseRow(2)).toEqual(rows(new THREE.Matrix4()));
    expect(poseRow(0)).toEqual(rows(new THREE.Matrix4().makeTranslation(-20, 0, 0)));
    expect(poseRow(1)).toEqual(Array(12).fill(0));
    // The all-zero row hides free slots and evicted points
    expect(poseRow(100)).toEqual(Array(12).fill(0));
  });

  it("applies a raised point budget before the next push", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 10 });
    push(ring, 1n, 4);
    push(ring, 2n, 4);
    ring.setMaxPoints(100); // raised, and more scans arrive before the next frame
    push(ring, 3n, 4);

    expect(ring.scanCount()).toBe(3);
    expect(ring.budgetEvictedUntil()).toBeUndefined();
  });

  it("puts new shape objects in the point set's layers (the selection highlight)", () => {
    const { ring, points } = makeRing();
    push(ring, 1n, 4);
    ring.updatePoses(transformTree, 0n, "map", "map");
    points.layers.set(5);
    ring.setStyle({ ...style, shape: "cube", outline: true });

    const shapes = points.children;
    expect(shapes.length).toBe(2);
    expect(shapes.every((child) => child.layers.mask === points.layers.mask)).toBe(true);
  });

  it("drops its point arrays on dispose, in case it stays selected", () => {
    const { ring, points } = makeRing();
    push(ring, 1n, 50);
    ring.dispose();

    expect(ring.pointCount()).toBe(0);
    expect(points.positionAttribute().array).toHaveLength(0);
  });
});

describe("DecayPointRing points of older scans", () => {
  const LATER = Infinity;

  /** Point values that tell which scan and point they are from */
  function sourceOf(time: bigint): ScanSource {
    return {
      message: { time: Number(time) },
      payload: new Uint8Array(8),
      pointDetails: (index) => ({ x: 0, y: 0, z: 0, intensity: Number(time) * 100 + index }),
    };
  }

  function pushWithSource(ring: DecayPointRing, time: bigint, count: number) {
    const { positions, colors } = scan(count, Number(time));
    ring.push(
      {
        receiveTime: time,
        messageTime: time,
        frameId: "lidar",
        pose: makePose(),
        source: sourceOf(time),
      },
      positions,
      colors,
    );
  }

  function pickAt(ring: DecayPointRing, index: number, drawnAt = LATER) {
    const part = ring.pickedPart(ring.points(), index, drawnAt);
    if (part === "stale") {
      throw new Error("stale");
    }
    return { scan: part.renderable as unknown as DecayScan, index: part.instanceIndex! };
  }

  it("finds the scan and the values of a picked point", () => {
    const { ring } = makeRing();
    pushWithSource(ring, 1n, 2);
    pushWithSource(ring, 2n, 3);
    ring.updatePoses(transformTree, 0n, "map", "map");

    const picked = pickAt(ring, 4);
    expect(picked.index).toBe(2);
    expect(picked.scan.userData.messageTime).toBe(2n);
    expect(picked.scan.topic).toBe("/points");
    expect(picked.scan.instanceDetails(2)).toEqual({ x: 2, y: 0, z: 0, intensity: 202 });
    // Placed where the GPU draws it: x = its message time
    expect(picked.scan.getWorldPosition(new THREE.Vector3()).x).toBe(2);
    // The same scan is the same object, so it can stay selected
    expect(pickAt(ring, 2).scan).toBe(picked.scan);
  });

  it("keeps a scan's values right after thinning moved the others", () => {
    const { ring } = makeRing({ maxEntries: 100, maxPoints: 8 });
    for (let time = 1n; time <= 4n; time++) {
      pushWithSource(ring, time, 2);
    }
    const before = new Map(
      [0, 2, 4, 6].map((index) => {
        const { scan: object } = pickAt(ring, index);
        return [object.userData.messageTime, object];
      }),
    );
    pushWithSource(ring, 5n, 2);
    pushWithSource(ring, 6n, 2);

    const total = ring.pointCount();
    const left = [...before].filter(([, object]) => object.partPose(1) !== "gone");
    expect(left.length).toBeGreaterThan(0);
    expect(left.length).toBeLessThan(4);
    for (const [time, object] of left) {
      const x = Number(time);
      expect(object.instanceDetails(1)).toEqual({ x, y: 0, z: 0, intensity: x * 100 + 1 });
    }
    expect(total).toBeLessThanOrEqual(8);
  });

  it("asks for another pick if the buffers changed after it was drawn", () => {
    const { ring } = makeRing();
    pushWithSource(ring, 1n, 2);
    expect(ring.pickedPart(ring.points(), 0, -1)).toBe("stale");
    expect(ring.pickedPart(ring.points(), 50, LATER)).toBe("stale");
    expect(ring.pickedPart(ring.points(), 0, LATER)).not.toBe("stale");
  });

  it("reads a scan again whose message wasn't kept, and names its values until then", async () => {
    const readSource = vi.fn<ReadScanSource>(async ({ messageTime }) => sourceOf(messageTime));
    const ring = new DecayPointRing(
      "/points",
      style,
      { maxEntries: 10, maxPoints: 100 },
      { readSource },
    );
    push(ring, 1n, 2);
    pushWithSource(ring, 2n, 2);

    const { scan: object } = pickAt(ring, 1);
    expect(object.instanceDetails(1)).toEqual({ x: 1, y: 0, z: 0, intensity: undefined });
    await Promise.all([object.loadDetails(), object.loadDetails()]);
    expect(readSource).toHaveBeenCalledTimes(1);
    expect(object.instanceDetails(1)).toEqual({ x: 1, y: 0, z: 0, intensity: 101 });
    expect(object.loadDetails()).toBeUndefined();
  });

  it("shows only the position if the message can't be read again", async () => {
    const { ring } = makeRing();
    push(ring, 1n, 2);
    pushWithSource(ring, 2n, 2);
    const { scan: object } = pickAt(ring, 0);
    await object.loadDetails();
    expect(object.instanceDetails(0)).toEqual({ x: 1, y: 0, z: 0 });
    expect(object.loadDetails()).toBeUndefined();
  });

  it("tries again after a read that failed", async () => {
    const readSource = vi
      .fn<ReadScanSource>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(sourceOf(1n));
    const limits = { maxEntries: 10, maxPoints: 100 };
    const ring = new DecayPointRing("/points", style, limits, { readSource });
    push(ring, 1n, 2);
    const { scan: object } = pickAt(ring, 0);
    await object.loadDetails();
    await object.loadDetails();
    expect(object.instanceDetails(0)).toMatchObject({ intensity: 100 });
  });

  it("draws a copy of a selected scan only, and drops it after", () => {
    const { ring } = makeRing();
    pushWithSource(ring, 1n, 2);
    pushWithSource(ring, 2n, 3);
    const { scan: object } = pickAt(ring, 2);
    ring.updatePoses(transformTree, 0n, "map", "map");
    expect(object.children).toHaveLength(0);

    object.layers.set(LAYER_SELECTED);
    ring.updatePoses(transformTree, 0n, "map", "map");
    const copy = object.children[0] as RasterPoints;
    expect(Array.from(copy.positionAttribute().array).filter((x) => x === 2)).toHaveLength(3);
    // A pick of the copy is a pick of the scan
    expect(ring.pickedPart(copy, 1, LATER)).toEqual({ renderable: object, instanceIndex: 1 });

    object.layers.set(LAYER_DEFAULT);
    ring.updatePoses(transformTree, 0n, "map", "map");
    expect(object.children).toHaveLength(0);
  });

  it("tells once a selected point is gone", () => {
    const { ring } = makeRing();
    pushWithSource(ring, 1n, 2);
    const { scan: object } = pickAt(ring, 1);
    expect(object.partPose(1)).toMatchObject({ position: { x: 1, y: 0, z: 0 } });
    ring.expire(2n);
    expect(object.partPose(1)).toBe("gone");
  });
});

describe("DecayPointRing filter", () => {
  /** Points at x = 0, 1, 2 … whose intensity is ten times that */
  const cloudOf = (count: number): ScanSource => {
    const data = new Float32Array(Array.from({ length: count }, (_, i) => i * 10));
    return {
      message: {},
      payload: data,
      pointDetails: (i) => ({ intensity: data[i] }),
      layout: () =>
        pointLayout({
          width: count,
          height: 1,
          point_step: 4,
          row_step: count * 4,
          is_bigendian: false,
          fields: [{ name: "intensity", offset: 0, datatype: 7, count: 1 }],
          data: new Uint8Array(data.buffer),
        })!,
    };
  };
  const filterOf = (text: string) =>
    createPointFilter(
      text,
      parseMessagePath(`/c.points[:]${text}`)!.messagePath.filter((part) => part.type === "filter"),
      new Map(),
      new Map(["x", "y", "z", "intensity"].map((name) => [name, { offset: 0, type: "float32" }])),
    );
  const setup = (kept?: KeptSources) => {
    const limits = { maxEntries: 10, maxPoints: 100 };
    const ring = new DecayPointRing("/points", style, limits, { kept });
    const add = (time: bigint, count: number) => {
      const positions = new Float32Array(count * 3).map((_, i) => (i % 3 === 0 ? i / 3 : 0));
      const info = { receiveTime: time, messageTime: time, frameId: "lidar", pose: makePose() };
      const source = cloudOf(count);
      ring.push({ ...info, recordId: `${time}`, source }, positions, new Uint8Array(count * 4));
    };
    const slots = () => {
      const words = ring.points().slotAttribute()!.array as Uint32Array;
      return Array.from(new Uint16Array(words.buffer, words.byteOffset, ring.capacity()));
    };
    /** The points of the first `count` that are drawn */
    const shown = (count: number) =>
      slots()
        .slice(0, count)
        .flatMap((slot, i) => (slot < limits.maxEntries ? [i] : []));
    return { ring, add, shown };
  };

  it("filters scans again when their message was read again", () => {
    const { ring, add, shown } = setup(new KeptSources(0));
    add(1n, 4);
    ring.setFilter(filterOf("{x>1}")); // the ring has the positions itself
    ring.updateFilter(Infinity);
    expect(shown(4)).toEqual([2, 3]);
    expect(ring.needsSources()).toBe(false);

    ring.setFilter(filterOf("{intensity<15}"));
    ring.updateFilter(Infinity);
    expect(shown(4)).toEqual([2, 3]);
    expect(ring.filterPending()).toBe(false); // a paused view must not redraw until it is read
    expect(ring.needsSources()).toBe(true);
    ring.refilter("1", cloudOf(4));
    ring.updateFilter(Infinity);
    expect(shown(4)).toEqual([0, 1]);
    expect(ring.needsSources()).toBe(false);
  });

  it("does not need the message again when only a limit changes", () => {
    const { ring, add, shown } = setup(new KeptSources(0));
    ring.setFilter(filterOf("{intensity<15}{x>0}"));
    add(1n, 4);
    expect(shown(4)).toEqual([1]);
    ring.setFilter(filterOf("{intensity<25}{x>0}"));
    expect(ring.needsSources()).toBe(false);
    ring.updateFilter(Infinity);
    expect(shown(4)).toEqual([1, 2]);
  });

  it("finds points by their index in the message, though it stores them in another order", () => {
    const { ring, add, shown } = setup();
    // More than 64 points are stored in an order that spreads them
    const original = () => {
      const { array } = ring.points().positionAttribute();
      return shown(65)
        .map((i) => array[i * 3]!)
        .sort((a, b) => a - b);
    };
    add(1n, 65);
    ring.setFilter(filterOf("{intensity - points[1].intensity<15}"));
    ring.updateFilter(Infinity);
    expect(original()).toEqual([0, 1, 2]);
    ring.setFilter(filterOf("{x - (points[0:2].x).@max<=1}"));
    ring.updateFilter(Infinity);
    expect(original()).toEqual([0, 1, 2, 3]);
  });

  it("filters older scans over several frames, in turns while the filter keeps changing", () => {
    const { ring, add, shown } = setup();
    for (const time of [1n, 2n, 3n]) {
      add(time, 2);
    }
    // Without any time left, a frame filters nothing; the clock moves on by 1 ms per look at it
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now++);
    try {
      const frame = (filter: string) => {
        ring.setFilter(filterOf(filter));
        ring.updateFilter(2);
        return shown(6);
      };
      expect(frame("{x<1}")).toEqual([0, 1, 2, 3, 4]);
      expect(ring.filterPending()).toBe(true);
      expect(frame("{x<0.5}")).toEqual([0, 1, 2, 4]);
      expect(frame("{x<0.25}")).toEqual([0, 2, 4]);
      ring.updateFilter(10);
      expect(ring.filterPending()).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });

  it("takes over the mask of the latest scan only from the same filter", () => {
    const { ring, shown } = setup();
    const filter = filterOf("{x>0}");
    ring.setFilter(filter);
    const addMasked = (time: bigint, key: string | undefined) => {
      const positions = new Float32Array([0, 0, 0, 1, 0, 0]);
      const info = { receiveTime: time, messageTime: time, frameId: "lidar", pose: makePose() };
      const filtered = { mask: new Uint32Array([0b01]), key };
      ring.push({ ...info, filtered }, positions, new Uint8Array(8));
    };
    addMasked(1n, filter?.key);
    addMasked(2n, "{x>5}");
    expect(shown(4)).toEqual([0, 3]);
  });

  it("keeps points hidden when the buffers grow and scans move", () => {
    const { ring, add, shown } = setup();
    ring.setFilter(filterOf("{intensity>15}"));
    add(1n, 4);
    add(2n, 40);
    expect(shown(6)).toEqual([2, 3]);
    ring.expire(2n);
    add(3n, 50);
    expect(shown(4)).toEqual([2, 3]);
  });

  it("hides points of a selected scan as well", () => {
    const { ring, add } = setup();
    add(1n, 4);
    const { renderable } = ring.pickedPart(ring.points(), 0, Infinity) as PickedPart;
    const selected = renderable as unknown as DecayScan;
    selected.layers.set(LAYER_SELECTED);
    ring.updatePoses(transformTree, 0n, "map", "map");
    ring.setFilter(filterOf("{intensity>15}"));
    ring.updateFilter(Infinity);
    ring.updatePoses(transformTree, 0n, "map", "map");
    const copy = selected.children[0] as RasterPoints;
    expect(copy.maskAttribute()!.array[0]).toBe(0b1100);
    ring.setFilter(filterOf("{intensity>25}"));
    ring.updateFilter(Infinity);
    ring.updatePoses(transformTree, 0n, "map", "map");
    expect(selected.children[0]).toBe(copy); // its points are not copied again
    expect(copy.maskAttribute()!.array[0]).toBe(0b1000);
    ring.setFilter(filterOf("{intensity>15}"));
    ring.updateFilter(Infinity);
    expect(selected.partPose(0)).toBe("gone");
    expect(selected.partPose(2)).toMatchObject({ position: { x: 2 } });
  });

  it("doesn't keep a history through a seek that is less dense in parts", () => {
    const { ring } = makeRing();
    const pushScans = (from: number, to: number) => {
      ring.setColoring({ key: "a", needsSource: false, colorsOf: () => undefined });
      for (let i = from; i < to; i++) {
        ring.push(
          {
            recordId: `${i}`,
            receiveTime: BigInt(i),
            messageTime: 0n,
            frameId: "",
            pose: makePose(),
          },
          ...pts(10),
        );
      }
      ring.covered.add({ from: 0n, to: BigInt(to) });
    };
    const keep = (from: bigint) =>
      ring.keepSpan({ from, to: 40n }, { decodeKey: "a", reservePoints: 0 });
    pushScans(0, 20);
    expect(keep(0n)).toBe(true);
    ring.enforceLimits({ maxPoints: 150, reservePoints: 0 });
    expect(ring.stride()).toBe(2);
    ring.enforceLimits({ maxPoints: 1000, reservePoints: 0 });
    expect(ring.stride()).toBe(1);
    pushScans(20, 30);
    expect(keep(0n)).toBe(false);
    expect(keep(20n)).toBe(true);
  });

  it("hides kept scans rather than place them in another fixed frame with few transforms", () => {
    const { ring, poseRow } = makeRing();
    push(ring, 1n, 10);
    push(ring, 2n, 10);
    const update = (fixedFrameId: string, { isTreePartial }: { isTreePartial: boolean }) => {
      ring.updatePoses(transformTree, 0n, fixedFrameId, fixedFrameId, { isTreePartial });
      return [0, 1].map((slot) => poseRow(slot).some((value) => value !== 0));
    };
    expect(update("map", { isTreePartial: false })).toEqual([true, true]);
    ring.holdPoses();
    expect(update("map", { isTreePartial: true })).toEqual([true, true]);
    expect(update("odom", { isTreePartial: true })).toEqual([false, false]);
    expect(update("map", { isTreePartial: false })).toEqual([true, true]);
  });
});

describe("DecayPointRing filter on the GPU", () => {
  const FIELDS = ["x", "y", "z", "intensity", "ring"];
  const TYPES: ShaderFields = new Map(FIELDS.map((name) => [name, "f32"]));
  const HIDDEN = 40;
  /** Point `i` of the scan received at `time` */
  const valuesOf = (time: number, i: number) => [i, (time * 7) % 5, i % 3, (i * time) % 50, i % 8];

  const layoutOf = (time: number, count: number, names = FIELDS): PointLayout => {
    const values = Array.from({ length: count }, (_, i) => valuesOf(time, i)).flat();
    return pointLayout({
      point_step: FIELDS.length * 4,
      fields: names.map((name) => ({
        name,
        offset: FIELDS.indexOf(name) * 4,
        datatype: 7,
        count: 1,
      })),
      data: new Uint8Array(new Float32Array(values).buffer),
    })!;
  };

  const filterOf = (text: string, types: ShaderFields | undefined = TYPES) =>
    createPointFilter(
      text,
      parseMessagePath(`/c.points[:]${text}`)!.messagePath.filter((part) => part.type === "filter"),
      new Map(),
      new Map(FIELDS.map((name) => [name, { offset: 0, type: "float32" }])),
      types,
    )!;

  /** The frame "map" for a scan that is at x = `offset` in it and turned by 90 degrees */
  const framesAt = (offset: number | undefined, names: readonly string[] = ["map"]): PointFrames =>
    new Map(
      offset == undefined
        ? []
        : names.map((name) => [name, [0, -1, 0, offset, 1, 0, 0, 0, 0, 0, 1, 0]]),
    );

  /** The transforms after change number `version` */
  const treeAt = (version: number) =>
    Object.assign(Object.create(transformTree) as Renderer["transformTree"], { version });

  function setup({
    maxPoints = 2000,
    kept,
    pagePoints,
    offsets = new Map(),
  }: {
    maxPoints?: number;
    kept?: KeptSources;
    pagePoints?: number;
    /** Where the scan of each time is in the frame "map", if known */
    offsets?: ReadonlyMap<number, number>;
  } = {}) {
    const limits = { maxEntries: HIDDEN, maxPoints };
    const ring = new DecayPointRing("/points", style, limits, {
      kept,
      pagePoints,
      findFrames: ({ messageTime }, names) => framesAt(offsets.get(Number(messageTime)), names),
    });
    const points = ring.points();
    const sourceOf = (time: number, count: number, names = FIELDS): ScanSource => {
      const layout = layoutOf(time, count, names);
      return {
        message: {},
        payload: layout.view,
        pointDetails: () => ({}),
        layout: () => layout,
      };
    };
    const add = (time: number, count: number, names = FIELDS) => {
      const xyz = new Float32Array(
        Array.from({ length: count }, (_, i) => valuesOf(time, i).slice(0, 3)).flat(),
      );
      const stamp = BigInt(time);
      ring.push(
        {
          receiveTime: stamp,
          messageTime: stamp,
          recordId: `${time}`,
          frameId: "lidar",
          pose: { ...makePose(), position: { x: time, y: count, z: 0 } },
          source: sourceOf(time, count, names),
        },
        xyz,
        new Uint8Array(count * 4),
      );
    };

    /** Stands in for the GPU: runs the queued tests on the buffers with the CPU's filter */
    const bitsOf = new Map<RasterPoints, Uint8Array>();
    let tests = 0;
    const draw = (gpuFilter: PointFilter | undefined) => {
      for (const page of ring.pages()) {
        drawPage(page, gpuFilter);
      }
    };
    const drawPage = (page: RasterPoints, gpuFilter: PointFilter | undefined) => {
      const capacity = page.capacity();
      let bits = bitsOf.get(page);
      if (bits?.length !== capacity) {
        bits = new Uint8Array(capacity).fill(2); // not known
        bitsOf.set(page, bits);
      }
      for (const { start, count, showsAll } of page.queuedFilter()) {
        tests++;
        const { shader, filters } = gpuFilter!;
        const stored = storedFields(shader!);
        const fields = page.filterFields();
        const positions = page.positionAttribute().array;
        const step = 3 + stored.length;
        const words = new Float32Array(count * step);
        const floats = fields && new Float32Array(fields.buffer);
        for (let i = 0; i < count; i++) {
          for (let axis = 0; axis < 3; axis++) {
            words[i * step + axis] = positions[(start + i) * 3 + axis]!;
          }
          for (let k = 0; k < stored.length; k++) {
            words[i * step + 3 + k] = floats![(start + i) * stored.length + k]!;
          }
        }
        const layout = pointLayout({
          point_step: step * 4,
          fields: ["x", "y", "z", ...stored].map((name, i) => ({
            name,
            offset: i * 4,
            datatype: 7,
            count: 1,
          })),
          data: new Uint8Array(words.buffer),
        })!;
        const names = shader!.frames;
        const frameRows = page.filterFrames()?.array;
        const slots = new Uint16Array(page.slotAttribute()!.array.buffer);
        const masks = new Map<number, ReturnType<typeof pointFiltersMask>>();
        for (let i = 0; i < count; i++) {
          // As the shader does, by the slot of each point
          const slot = names.length > 0 ? slots[start + i]! : 0;
          if (!masks.has(slot)) {
            const at = (n: number) => (slot * names.length + n) * FRAME_FLOATS;
            const frames = new Map(
              names.map((name, n) => [name, frameRows!.slice(at(n), at(n + 1))] as const),
            );
            masks.set(slot, pointFiltersMask(layout, filters, frames));
          }
          bits[start + i] = Number(showsAll || isPointVisible(masks.get(slot), i));
        }
      }
      page.clearFilterQueue();
    };

    /** The drawn points of each scan, by the time in its pose */
    const shown = (): Map<number, number[]> => {
      const result = new Map<number, number[]>();
      if (ring.capacity() === 0) {
        return result;
      }
      ring.updatePoses(transformTree, 0n, "map", "map");
      const poses = points.poses()!;
      for (const page of ring.pages()) {
        const slotWords = page.slotAttribute()!.array as Uint32Array;
        const slots = new Uint16Array(slotWords.buffer, slotWords.byteOffset, page.capacity());
        const xyz = page.positionAttribute().array;
        const hasMask = page.maskAttribute() != undefined;
        const bits = bitsOf.get(page);
        for (const [at, slot] of slots.entries()) {
          if (slot === HIDDEN) {
            continue;
          }
          if (hasMask && bits?.[at] === 2) {
            throw new Error(`Point ${at} was never tested`);
          }
          if (!hasMask || bits?.[at] === 1) {
            // The pose is 2 * time plus the origin of the rows
            const place = poses[slot * 12 + 3]!;
            result.set(place, [...(result.get(place) ?? []), xyz[at * 3]!]);
          }
        }
      }
      return result;
    };
    return { ring, points, add, draw, shown, sourceOf, tests: () => tests };
  }

  const expected = (time: number, count: number, text: string | undefined, offset?: number) => {
    const indexes = Array.from({ length: count }, (_, i) => i);
    if (text == undefined || (text.includes("@in") && offset == undefined)) {
      return indexes;
    }
    const mask = pointFiltersMask(
      layoutOf(time, count),
      filterOf(text, undefined).filters,
      framesAt(offset),
    );
    return indexes.filter((i) => isPointVisible(mask, i));
  };

  it("tests every scan at once when a limit changes, and writes nothing on the CPU", () => {
    const { ring, points, add, draw, tests } = setup();
    ring.setFilter(filterOf("{intensity>10}"));
    for (let time = 1; time <= 5; time++) {
      add(time, 100);
    }
    const slots = points.slotAttribute()!;
    draw(filterOf("{intensity>10}"));
    const before = { tests: tests(), slots: slots.version, mask: points.maskAttribute() };
    const fields = points.filterFields();

    ring.setFilter(filterOf("{intensity>25}"));
    expect(points.queuedFilter()).toEqual([{ start: 0, count: 500, showsAll: false }]);
    ring.updateFilter(0);
    expect(ring.filterPending()).toBe(false);
    draw(filterOf("{intensity>25}"));
    expect(tests()).toBe(before.tests + 1);
    expect(slots.version).toBe(before.slots);
    expect(points.maskAttribute()).toBe(before.mask);
    expect(points.filterFields()).toBe(fields);
  });

  it("drops the test with the filter", () => {
    const { ring, points, add } = setup();
    ring.setFilter(filterOf("{x>1}"));
    add(1, 4);
    expect(points.maskAttribute()).toBeDefined();
    ring.setFilter(undefined);
    expect(points.maskAttribute()).toBeUndefined();
  });

  it("keeps what a scan shows while its fields are not known", () => {
    const { ring, add, draw, shown, sourceOf } = setup({ kept: new KeptSources(0) });
    ring.setFilter(filterOf("{x>1}"));
    add(1, 6);
    draw(filterOf("{x>1}"));
    ring.setFilter(filterOf("{ring<4}"));
    ring.updateFilter();
    draw(filterOf("{ring<4}"));
    expect([...shown().values()]).toEqual([[2, 3, 4, 5]]);
    expect(ring.needsSources()).toBe(true);
    ring.refilter("1", sourceOf(1, 6));
    ring.updateFilter();
    draw(filterOf("{ring<4}"));
    expect([...shown().values()]).toEqual([[0, 1, 2, 3]]);
  });

  it("filters each scan by the fields it has", () => {
    const { ring, points, add, draw, shown } = setup();
    const [full, partial] = [TYPES, new Map(["x", "y", "z"].map((name) => [name, "f32"] as const))];
    const text = "{intensity<10}";
    ring.setFilter(filterOf(text, full));
    add(1, 12); // intensity is the index
    draw(filterOf(text));
    // Clouds without the field don't take the filter away from those with it
    ring.setFilter(filterOf(text, partial));
    add(2, 12, ["x", "y", "z"]);
    ring.updateFilter(Infinity);
    draw(filterOf(text));
    expect([...shown().values()]).toEqual([expected(1, 12, text)]);
    // Neither do they show what the field's buffer happens to hold for them
    ring.setFilter(filterOf(text, full));
    add(3, 12);
    ring.updateFilter(Infinity);
    draw(filterOf(text));
    expect([...shown().values()]).toEqual([expected(1, 12, text), expected(3, 12, text)]);
    expect(points.filterFields()).toBeDefined();
  });

  it("compares each scan in another frame from where it was itself", () => {
    // y in the map is the index, x is the offset minus (time * 7) % 5
    const offsets = new Map([
      [1, 0],
      [2, 10],
    ]);
    const { ring, points, add, draw, shown, tests } = setup({ offsets });
    const text = '{@in("map").x>5}';
    const update = (version: number) => {
      ring.updatePoses(treeAt(version), 0n, "map", "map");
      ring.updateFilter(Infinity);
      const before = tests();
      draw(filterOf(text));
      return tests() - before;
    };
    // Rows are relative to the newest scan when they were first placed, and 2 apart
    const scans = () => [...shown().keys()].map((x) => 3 + x / 2);
    ring.setFilter(filterOf(text));
    for (const time of [1, 2, 3]) {
      add(time, 2);
    }
    update(1);
    // The third has no transform yet, so its points show
    expect(scans()).toEqual([2, 3]);
    expect(ring.missingFrame()).toMatchObject({ missing: "map", messageTime: 3n });

    offsets.set(3, 1);
    const fields = points.filterFields();
    update(2);
    expect(scans()).toEqual([2]);
    expect(ring.missingFrame()).toBeUndefined();
    expect(points.filterFields()).toBe(fields);

    // Nothing is tested again while the transforms stay the same, and then only what they move
    expect(update(3)).toBe(0);
    offsets.set(1, 20);
    expect(update(4)).toBe(1);
    expect(scans()).toEqual([1, 2]);

    // Too far away for the floats of the GPU
    offsets.set(3, 1e7);
    update(5);
    expect(scans()).toEqual([1, 2, 3]);
    offsets.set(3, -1e7);
    update(6);
    expect(scans()).toEqual([1, 2]);
  });

  it("shows all points of a selected scan once its transform is gone", () => {
    const offsets = new Map([[1, 0]]);
    const { ring, add, draw } = setup({ offsets });
    const filter = filterOf('{@in("map").y>0}');
    ring.setFilter(filter);
    add(1, 2);
    ring.updatePoses(treeAt(1), 0n, "map", "map");
    ring.updateFilter(Infinity);
    draw(filter);
    const { renderable } = ring.pickedPart(ring.points(), 0, Infinity) as PickedPart;
    const selected = renderable as unknown as DecayScan;
    selected.layers.set(LAYER_SELECTED);
    const mask = () => (selected.children[0] as RasterPoints).maskAttribute()?.array[0];
    ring.updatePoses(treeAt(1), 0n, "map", "map");
    expect(mask()).toBe(0b10);
    offsets.clear();
    ring.updatePoses(treeAt(2), 0n, "map", "map");
    ring.updateFilter(Infinity);
    expect(mask()).toBeUndefined();
  });

  it("colors scans again when the transforms of their colors change", () => {
    const offsets = new Map<number, number>();
    const { ring, points } = setup({ offsets });
    const colorsOf = vi.fn((_scan, _source, positions: () => Float32Array, frames: PointFrames) => {
      const value = frames.get("map")?.[3] ?? 99;
      const colors = new Uint8Array((positions().length / 3) * 4).fill(value);
      return { colors };
    });
    ring.setColoring({ key: "map", needsSource: false, frames: ["map"], colorsOf });
    const pose = makePose();
    for (const time of [1, 2]) {
      const [xyz, colors] = pts(1);
      const receiveTime = BigInt(time);
      const info = { receiveTime, messageTime: receiveTime, frameId: "lidar", pose };
      ring.push({ ...info, colorFrames: new Map() }, xyz, colors.fill(99));
    }
    const red = () => {
      const { array } = points.colorAttribute();
      return [0, 4].map((at) => new Uint8Array(array.buffer)[at]);
    };
    const update = (version: number) => {
      ring.updatePoses(treeAt(version), 0n, "map", "map");
      ring.updateColors(Infinity);
    };
    update(1);
    expect(colorsOf).not.toHaveBeenCalled();
    expect(ring.missingFrame()?.missing).toBe("map");
    offsets.set(1, 7).set(2, 8);
    update(2);
    update(3);
    expect(red()).toEqual([7, 8]);
    expect(colorsOf).toHaveBeenCalledTimes(2);
    expect(ring.missingFrame()).toBeUndefined();
    // Scans that wait for their turn may have been colored without it
    ring.setColoring({ key: "odom", needsSource: false, frames: ["odom"], colorsOf });
    expect(ring.missingFrame()).toBeUndefined();
  });

  it("tests all points again when the buffers of a scan shrink", () => {
    const raster = new RasterPoints("scan");
    const arrays = (count: number) =>
      [new Float32Array(count * 3), new Uint8Array(count * 4)] as const;
    raster.setArrays(...arrays(1000));
    const { shader } = filterOf("{x>1}");
    raster.setFilter(shader!, { fields: undefined, cpuMask: () => undefined });
    raster.clearFilterQueue();
    raster.setArrays(...arrays(100));
    expect(raster.queuedFilter()).toEqual([{ start: 0, count: 100, showsAll: false }]);
    raster.dispose();
  });

  it("tells the CPU which points it shows", () => {
    const { ring, add } = setup();
    ring.setFilter(filterOf("{intensity>10}"));
    add(3, 8); // intensities 0, 3, 6 …
    const { renderable } = ring.pickedPart(ring.points(), 0, Infinity) as PickedPart;
    const older = renderable as unknown as DecayScan;
    expect(older.partPose(3)).toBe("gone");
    expect(older.partPose(4)).toMatchObject({ position: { x: 4 } });
    ring.setFilter(filterOf("{intensity<10}"));
    expect(older.partPose(3)).toMatchObject({ position: { x: 3 } });
    expect(older.partPose(4)).toBe("gone");
  });

  it.each([
    { name: "one page", pagePoints: undefined },
    { name: "small pages", pagePoints: 250 },
  ])("shows the right points whatever happens in between, in $name", ({ pagePoints }) => {
    const FILTERS = [
      "{x>5}",
      "{x>9}",
      "{@norm<12}",
      "{intensity>10}",
      "{intensity<30}{x>2}",
      "{ring==3 or intensity>40}",
      "{x.@sin>0}", // only on the CPU
      "{ring.@cos>0}",
      '{@in("map").y>5}',
      '{@in("map").x>3}{intensity<30}',
      '{@in("map").@norm<20 or x>50}',
      '{@in("map").x.@round>2}', // only on the CPU
      undefined,
    ];
    let seed = 1;
    const next = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    let mostPages = 0;
    for (let round = 0; round < 40; round++) {
      const offsets = new Map<number, number>();
      const { ring, points, add, draw, shown } = setup({
        maxPoints: 300 + next(1000),
        pagePoints,
        offsets,
      });
      const counts = new Map<number, number>();
      let text: string | undefined;
      let time = 0;
      let onGpu: PointFilter | undefined;
      for (let step = 0; step < 60; step++) {
        const action = next(10);
        if (action < 5) {
          time++;
          const count = 1 + next(120);
          counts.set(time, count);
          if (next(4) > 0) {
            offsets.set(time, next(20) - 10);
          }
          add(time, count);
        } else if (action < 8) {
          text = FILTERS[next(FILTERS.length)];
          const filter = text == undefined ? undefined : filterOf(text);
          ring.setFilter(filter);
        } else if (action === 8) {
          ring.expire(BigInt(Math.max(0, time - next(12))));
        } else if (time > 0) {
          // Transforms arrive, change, or put a scan too far away for floats
          for (let i = 0; i < 3; i++) {
            offsets.set(1 + next(time), next(4) === 0 ? 1e6 + next(9) : next(20) - 10);
          }
        }
        ring.updatePoses(treeAt(step + 1), 0n, "map", "map");
        const isDone = next(3) > 0;
        ring.updateFilter(isDone ? Infinity : 0);
        const filter = text == undefined ? undefined : filterOf(text);
        if (filter?.shader && points.maskAttribute() && isDone) {
          onGpu = filter;
        }
        if (!isDone && ring.filterPending()) {
          continue; // the queue waits for the next frame
        }
        draw(filter?.shader ? filter : onGpu);
        // A scan of more than 64 points is stored in another order
        const drawn = [...shown().values()].map((xs) => xs.toSorted((a, b) => a - b).join());
        const held: string[] = [];
        for (const [each, count] of counts) {
          const xs = ring.holdsRecord(`${each}`)
            ? expected(each, count, text, offsets.get(each))
            : [];
          if (xs.length > 0) {
            held.push(xs.join());
          }
        }
        expect(drawn.sort()).toEqual(held.sort());
        mostPages = Math.max(mostPages, ring.pages().length);
      }
      ring.dispose();
    }
    expect(mostPages > 1).toBe(pagePoints != undefined);
  });
});
