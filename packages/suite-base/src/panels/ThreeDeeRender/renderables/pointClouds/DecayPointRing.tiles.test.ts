// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { DEFAULT_POINT_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/topics";
import { makePose, Pose } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";

import { pointStyle } from "../pointExtensionUtils";
import { DecayPointRing } from "./DecayPointRing";
import type { DecayScan } from "./DecayScan";
import { TILE_WORDS } from "./TileCuller";

const COUNT = 3000;
const style = pointStyle({ ...DEFAULT_POINT_SETTINGS, visible: true });
const transformTree = {
  apply: (out: Pose, input: Pose) => Object.assign(out, input),
  isComplete: () => false,
  version: 0,
} as unknown as Renderer["transformTree"];

/** Point `i` of scan `time` is at x = i, with colors that say `i` and `time` */
function makeScan(time: number, count = COUNT) {
  const positions = Float32Array.from({ length: count * 3 }, (_, at) =>
    at % 3 === 0 ? at / 3 : at % 3 === 1 ? ((at * 7) % 50) - 25 : time,
  );
  const colors = new Uint8Array(
    Uint32Array.from({ length: count }, (_, i) => (0xff000000 | (time << 16) | i) >>> 0).buffer,
  );
  return { positions, colors };
}

function setup(limits = { maxEntries: 100, maxPoints: 100_000 }, pagePoints?: number) {
  const ring = new DecayPointRing("/points", style, limits, { pagePoints });
  const points = ring.points();
  const push = (
    time: number,
    count = COUNT,
    { unpainted, painted }: { unpainted?: Uint8Array; painted?: Uint8Array } = {},
  ) => {
    const { positions, colors } = makeScan(time, count);
    ring.push(
      {
        receiveTime: BigInt(time),
        messageTime: BigInt(time),
        frameId: "lidar",
        pose: makePose(),
        source: {
          message: {},
          payload: new Uint8Array(0),
          pointDetails: (index) => ({ number: index }),
        },
      },
      positions,
      colors,
      unpainted,
      painted,
    );
  };
  /** x of each point by its scan, as the tiles draw them, after checking what each tile says */
  const drawn = () => {
    const byScan = new Map<number, number[]>();
    for (const page of ring.pages()) {
      const words = page.tileAttribute()!.array as Uint32Array;
      const floats = new Float32Array(words.buffer);
      const positions = page.positionAttribute().array;
      const slots = page.slotAttribute()!.array as Uint32Array;
      for (let at = 0; at < page.tileCount * TILE_WORDS; at += TILE_WORDS) {
        const [x, y, z, radius] = floats.subarray(at);
        const [start, count, slot] = words.subarray(at + 4);
        for (let i = start!; i < start! + count!; i++) {
          const p = positions.subarray(i * 3);
          expect(Math.hypot(p[0]! - x!, p[1]! - y!, p[2]! - z!)).toBeLessThanOrEqual(
            radius! + 1e-3,
          );
          expect((slots[i >> 1]! >> ((i & 1) * 16)) & 0xffff).toBe(slot);
          const xs = byScan.get(p[2]!) ?? [];
          byScan.set(p[2]!, xs);
          xs.push(p[0]!);
        }
      }
    }
    return new Map([...byScan].map(([time, xs]) => [time, xs.toSorted((a, b) => a - b)]));
  };
  return { ring, points, push, drawn };
}

const all = (count = COUNT) => Array.from({ length: count }, (_, i) => i);

describe("DecayPointRing tiles", () => {
  it("has each point of each scan in one tile, whatever happened to the scans", () => {
    const { ring, push, drawn } = setup({ maxEntries: 100, maxPoints: 20_000 });
    push(1);
    push(2, 500);
    push(3);
    expect(drawn()).toEqual(
      new Map([
        [1, all()],
        [2, all(500)],
        [3, all()],
      ]),
    );

    ring.expire(2n);
    push(4, 7000); // grows the buffers, which moves the scans
    push(5, 10);
    expect(drawn()).toEqual(
      new Map([
        [2, all(500)],
        [3, all()],
        [4, all(7000)],
        [5, all(10)],
      ]),
    );

    for (let time = 6; time < 40; time++) {
      push(time, 1500); // thins the history again and again
    }
    const scans = drawn();
    expect(scans.size).toBe(ring.scanCount());
    expect([...scans.values()].reduce((sum, xs) => sum + xs.length, 0)).toBe(ring.pointCount());
    ring.dispose();
  });

  it("reuses the tiles of scans that are gone", () => {
    const { ring, points, push } = setup();
    for (let time = 1; time < 50; time++) {
      push(time);
      ring.expire(BigInt(time - 1));
    }

    expect(points.tileCount).toBeLessThanOrEqual(3 * Math.ceil(COUNT / 1024));
    ring.dispose();
  });

  it("knows picked points by their number in the message", () => {
    const { ring, points, push } = setup();
    push(1);
    push(2);
    ring.updatePoses(transformTree, 0n, "map", "map");
    const positions = points.positionAttribute().array;

    for (const index of [0, 1, 1700, COUNT, COUNT + 1234]) {
      const part = ring.pickedPart(points, index, Infinity);

      if (part === "stale") {
        throw new Error("no scan at this point");
      }
      const { renderable, instanceIndex } = part;
      expect(instanceIndex).toBe(positions[index * 3]); // x is the number
      const scan = renderable as unknown as DecayScan;
      const position = { x: positions[index * 3], y: positions[index * 3 + 1] };
      expect(scan.instanceDetails(instanceIndex!)).toMatchObject({
        number: instanceIndex,
        ...position,
      });
      expect(scan.partPose(instanceIndex)).toMatchObject({ position });
    }
    ring.dispose();
  });

  it("keeps colors, also those from before camera colors, with their points", () => {
    const { ring, points, push } = setup();
    const unpainted = makeScan(9).colors;
    const painted = Uint8Array.from({ length: COUNT }, (_, i) => i % 2);
    push(1, COUNT, { unpainted, painted });
    const positions = points.positionAttribute().array;
    const numbers = () => {
      const colors = points.colorAttribute().array as Uint32Array;
      return all().map((i) => ({ x: positions[i * 3], number: colors[i]! & 0xffff }));
    };
    const scanOfColors = () => (points.colorAttribute().array[0]! >> 16) & 0xff;

    expect(numbers().every(({ x, number }) => x === number)).toBe(true);
    expect(scanOfColors()).toBe(1);

    ring.updateCameraFallback({ hide: true });
    const colors = points.colorAttribute().array as Uint32Array;
    // Points the camera didn't see are hidden
    expect(all().every((i) => colors[i]! >>> 24 === (positions[i * 3]! % 2 === 1 ? 255 : 0))).toBe(
      true,
    );

    ring.recolor();
    expect(numbers().every(({ x, number }) => x === number)).toBe(true);
    expect(scanOfColors()).toBe(9);
    ring.dispose();
  });

  it("finds a scan that is pushed again, though it is stored in another order", () => {
    const { ring, push } = setup();
    push(1);
    push(1);

    expect(ring.scanCount()).toBe(1);
    const { positions, colors } = makeScan(1);
    expect(ring.holds(1n, 1n, positions, colors)).toBe(true);
    positions[0]! += 1;
    expect(ring.holds(1n, 1n, positions, colors)).toBe(false);
    ring.dispose();
  });

  it("spreads a long history over pages, and gives them back", () => {
    const { ring, points, push, drawn } = setup({ maxEntries: 200, maxPoints: 100_000 }, 20_000);
    for (let time = 1; time <= 30; time++) {
      push(time);
    }
    const poses = points.poses();

    // 6 scans per page
    expect(ring.pages()).toHaveLength(5);
    expect(ring.capacity()).toBeLessThanOrEqual(100_000);
    expect(ring.stride()).toBe(1);
    expect(drawn().size).toBe(30);
    for (const page of ring.pages()) {
      expect(page.posesOwner()).toBe(points);
      expect(page.poses()).toBe(poses);
    }

    // At the limit it thins, and new scans take the free places
    for (let time = 31; time <= 80; time++) {
      push(time);
    }
    expect(ring.pointCount()).toBeLessThanOrEqual(100_000);
    expect([...drawn().values()].every((xs) => xs.length === COUNT)).toBe(true);
    expect(drawn().size).toBe(ring.scanCount());
    ring.dispose();
  });

  it("knows which page a picked point is in", () => {
    const { ring, push } = setup({ maxEntries: 200, maxPoints: 100_000 }, 7000);
    for (let time = 1; time <= 5; time++) {
      push(time);
    }
    ring.updatePoses(transformTree, 0n, "map", "map");
    const [, second] = ring.pages();

    const part = ring.pickedPart(second!, 1234, Infinity);

    const xyz = second!.positionAttribute().array;
    expect(part).toMatchObject({ instanceIndex: xyz[1234 * 3] });
    expect(part).toMatchObject({ renderable: { visible: true } });
    ring.setStyle({ ...style, shape: "cube", cubeSize: 1 });
    const cubes = second!.children[0]!;
    expect(ring.pickedPart(cubes, 1234, Infinity)).toEqual(part);
    ring.dispose();
  });

  it("knows a point picked on the highlight by its number in the message too", () => {
    const { ring, points, push } = setup();
    push(1);
    ring.updatePoses(transformTree, 0n, "map", "map");
    const picked = ring.pickedPart(points, 1700, Infinity);
    if (picked === "stale") {
      throw new Error("no scan at this point");
    }
    const highlight = new THREE.Object3D();
    picked.renderable.add(highlight);

    expect(ring.pickedPart(highlight, 1700, Infinity)).toEqual(picked);
    expect(picked.instanceIndex).not.toBe(1700);
    ring.dispose();
  });

  it("lets the density be measured once a scan gets its first pose", () => {
    const { ring, points, push } = setup();
    let hasTransform = false;
    const late = {
      apply: (out: Pose, input: Pose, _r: string, _f: string, frame: string) =>
        frame === "map" || hasTransform ? Object.assign(out, input) : undefined,
      isComplete: () => false,
      version: 0,
    };
    const tree = late as unknown as Renderer["transformTree"];
    push(1);
    ring.updatePoses(tree, 0n, "map", "map");
    const before = points.tilesVersion();
    hasTransform = true;
    late.version++;

    ring.updatePoses(tree, 0n, "map", "map");
    expect(points.tilesVersion()).toBeGreaterThan(before);

    const placed = points.tilesVersion();
    late.version++;
    ring.updatePoses(tree, 0n, "map", "map");
    expect(points.tilesVersion()).toBe(placed);
    ring.dispose();
  });
});
