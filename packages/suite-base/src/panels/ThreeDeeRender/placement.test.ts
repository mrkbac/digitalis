// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import {
  changeOf,
  findSameLink,
  lookupOf,
  PoseLookup,
  recordLookup,
  recordPlacement,
  tracePlacement,
} from "./placement";
import { AnyFrameId, CoordinateFrame, Transform, TransformTree } from "./transforms";

const NO_ROTATION: [number, number, number, number] = [0, 0, 0, 1];
const QUARTER_TURN: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

function at(x: number, rotation = NO_ROTATION): Transform {
  return new Transform([x, 0, 0], [...rotation]);
}

function lookup(overrides: Partial<PoseLookup> = {}): PoseLookup {
  return {
    pose: { position: { x: 1, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
    renderFrameId: "base_link",
    fixedFrameId: "map",
    srcFrameId: "lidar",
    dstTime: 200n,
    srcTime: 150n,
    ...overrides,
  };
}

/** map <- base_link (moving 10 m per 100 ns) <- lidar (static, turned by 90 degrees) */
function createTree(): TransformTree {
  const tree = new TransformTree();
  tree.addTransform("lidar", "base_link", 0n, at(2, QUARTER_TURN));
  tree.addTransform("base_link", "map", 100n, at(10));
  tree.addTransform("base_link", "map", 200n, at(20));
  return tree;
}

const isStatic = (frameId: string) => frameId === "lidar";

describe("tracePlacement", () => {
  it("shows both legs with the samples each transform was computed from", () => {
    const { drawn, legs, missing } = tracePlacement(createTree(), lookup(), isStatic);

    expect(missing).toBeUndefined();
    // At 150 the car was at 15 m, the point at 15 + 2 m and 1 m to the left; at 200 the car is at 20
    expect(drawn!.position[0]).toBeCloseTo(-3);
    expect(drawn!.position[1]).toBeCloseTo(1);

    expect(legs.map(({ from, to, time }) => ({ from, to, time }))).toEqual([
      { from: "lidar", to: "map", time: 150n },
      { from: "map", to: "base_link", time: 200n },
    ]);
    const [toFixed, toDisplay] = legs;
    expect(toFixed!.links.map((link) => [link.child, link.parent, link.isDown])).toEqual([
      ["lidar", "base_link", false],
      ["base_link", "map", false],
    ]);
    expect(toFixed!.links[0]).toMatchObject({ isStatic: true, after: undefined });
    expect(toFixed!.links[1]).toMatchObject({
      isStatic: false,
      pose: { position: [15, 0, 0] },
      before: { time: 100n, pose: { position: [10, 0, 0] } },
      after: { time: 200n, pose: { position: [20, 0, 0] } },
    });
    expect(toDisplay!.links).toMatchObject([
      { child: "base_link", isDown: true, before: { time: 200n }, after: { time: 200n } },
    ]);
  });

  it("tells a held last sample from a first sample that comes later", () => {
    const [late] = tracePlacement(createTree(), lookup({ srcTime: 900n }), isStatic).legs;
    expect(late!.links[1]).toMatchObject({ before: { time: 200n }, after: undefined });
    const [early] = tracePlacement(createTree(), lookup({ srcTime: 50n }), isStatic).legs;
    expect(early!.links[1]).toMatchObject({ before: undefined, after: { time: 100n } });
  });

  it("lists links from the object to the display frame through a common ancestor", () => {
    const tree = createTree();
    tree.addTransform("arm", "base_link", 0n, at(1));
    tree.addTransform("hand", "arm", 0n, at(1));
    const { legs } = tracePlacement(
      tree,
      lookup({ renderFrameId: "hand", fixedFrameId: "lidar", srcFrameId: "lidar", srcTime: 200n }),
      isStatic,
    );
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ from: "lidar", to: "hand" });
    expect(legs[0]!.links.map((link) => [link.child, link.isDown])).toEqual([
      ["lidar", false],
      ["arm", true],
      ["hand", true],
    ]);
  });

  it("includes manual offsets", () => {
    const tree = createTree();
    tree.frame("lidar")!.offsetPosition = [0, 0, 5];
    const [leg] = tracePlacement(tree, lookup(), isStatic).legs;
    expect(leg!.links[0]).toMatchObject({
      pose: { position: [2, 0, 5] },
      before: { pose: { position: [2, 0, 0] } },
      offset: { xyz: [0, 0, 5], rpy: [0, 0, 0] },
    });
  });

  it("explains frames without a connection", () => {
    const tree = createTree();
    tree.addTransform("camera", "mast", 0n, at(1));
    const placement = tracePlacement(tree, lookup({ srcFrameId: "camera" }), isStatic);
    expect(placement.drawn).toBeUndefined();
    expect(placement.missing).toContain("separate trees");
  });

  it.each([
    { name: "up", srcFrameId: "tool", renderFrameId: "map", isDown: false },
    { name: "down", srcFrameId: "map", renderFrameId: "tool", isDown: true },
  ])("shows the gap in the chain when walking $name", ({ srcFrameId, renderFrameId, isDown }) => {
    const tree = createTree();
    // "arm" has a parent but no sample
    tree.getOrCreateFrame("arm").setParent(tree.frame("base_link")!);
    tree.addTransform("tool", "arm", 0n, at(1));
    const { drawn, legs } = tracePlacement(tree, lookup({ srcFrameId, renderFrameId }), isStatic);

    expect(drawn).toBeUndefined();
    expect(legs).toHaveLength(1);
    const links = [
      { child: "tool", parent: "arm", pose: { position: [1, 0, 0] } },
      { child: "arm", parent: "base_link", gap: "missing" },
      { child: "base_link", parent: "map", gap: "notLookedUp" },
    ].map((link) => ({ ...link, isDown }));
    expect(legs[0]!.links).toMatchObject(isDown ? links.reverse() : links);
  });

  it("keeps the object's own pose when there is no display frame", () => {
    const frame: AnyFrameId = CoordinateFrame.FALLBACK_FRAME_ID;
    const { drawn, legs } = tracePlacement(
      createTree(),
      lookup({ renderFrameId: frame, fixedFrameId: frame }),
      isStatic,
    );
    expect(drawn!.position).toEqual([1, 0, 0]);
    expect(legs).toEqual([]);
  });

  it("stops observing after the lookup", () => {
    const tree = createTree();
    const { legs } = tracePlacement(tree, lookup(), isStatic);
    const links = legs[0]!.links.length;
    tree
      .frame("map")!
      .applyLocal(lookup().pose, lookup().pose, tree.frame("lidar") as CoordinateFrame, 150n);
    expect(legs[0]!.links).toHaveLength(links);
  });
});

describe("recordPlacement", () => {
  const record = (object: THREE.Object3D, time: bigint) => {
    recordLookup(object, lookup().pose, "base_link", "map", "lidar", time, time);
  };

  it("finds the lookup of the object or the parent that carries it, only while recording", () => {
    const scene = new THREE.Scene();
    const parent = new THREE.Object3D();
    const child = new THREE.Object3D();
    scene.add(parent.add(child));

    record(parent, 1n);
    expect(lookupOf(child)).toBeUndefined();

    const recording = recordPlacement(child);
    record(parent, 1n);
    expect(lookupOf(child)).toMatchObject({ srcFrameId: "lidar", dstTime: 1n });
    // The next frame doesn't place it: hidden
    recording.clear();
    expect(lookupOf(child)).toBeUndefined();
    record(parent, 1n);
    parent.removeFromParent();
    expect(lookupOf(child)).toBeUndefined();

    recording.stop();
    expect(parent.userData).toEqual({});
  });
});

describe("changeOf", () => {
  const pose = (x: number, z: number, w: number) => ({
    position: [x, 0, 0] as [number, number, number],
    rotation: [0, 0, z, w] as [number, number, number, number],
  });

  it("measures the distance and the turn", () => {
    const change = changeOf(pose(1, 0, 1), pose(4, Math.SQRT1_2, Math.SQRT1_2))!;
    expect(change.meters).toBeCloseTo(3);
    expect(change.degrees).toBeCloseTo(90);
  });

  it("doesn't need unit quaternions, and takes one of zeros as no rotation", () => {
    expect(changeOf(pose(1, 0, 0), pose(1, 0, 0.5))).toBeUndefined();
    expect(changeOf(pose(1, 0, 0.5), pose(1, 2, 2))!.degrees).toBeCloseTo(90);
  });

  it("takes both quaternions of one rotation as the same, and leaves out what rounds to 0", () => {
    expect(changeOf(pose(1, 0, 1), pose(1.0001, 0, -1))).toBeUndefined();
  });
});

describe("findSameLink", () => {
  it("tells a new link from one on a way that wasn't taken", () => {
    const link = { child: "a", parent: "b", gap: "missing" as const, isDown: false };
    const leg = { from: "a", to: "b", time: 0n, links: [link] };
    const placement = { lookup: lookup(), drawn: undefined, legs: [leg] };
    expect(findSameLink(placement, leg, link)).toBe(link);
    expect(findSameLink(placement, leg, { ...link, child: "c" })).toBe("new");
    expect(findSameLink({ ...placement, legs: [] }, leg, link)).toBeUndefined();
  });
});
