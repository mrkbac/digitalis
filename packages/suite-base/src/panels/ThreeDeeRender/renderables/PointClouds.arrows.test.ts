// SPDX-License-Identifier: MPL-2.0

import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { PointCloud2, PointFieldType } from "@digitalis/suite-base/panels/ThreeDeeRender/ros";

import { Transform, TransformTree } from "../transforms";
import { PointClouds } from "./PointClouds";
import { DecayPointRing } from "./pointClouds/DecayPointRing";
import { RasterPoints } from "./pointClouds/RasterPoints";

const topic = "/radar";
type Point = { x: number; y: number; z: number; velocity: number };
const POINTS: Point[] = [
  { x: 1, y: 0, z: 0, velocity: 5 },
  { x: 3, y: 4, z: 0, velocity: -2 },
];

function makeCloud(points: Point[], time: number, { isLarge = false } = {}): PointCloud2 {
  const values = points.flatMap((p) => Object.values(p));
  // Part of a buffer with more than is kept of older messages
  const buffer = new ArrayBuffer(isLarge ? 2 ** 27 : values.length * 4);
  new Float32Array(buffer).set(values);
  return {
    header: { stamp: { sec: time, nsec: 0 }, frame_id: "base_link", seq: 0 },
    height: 1,
    width: points.length,
    is_bigendian: false,
    point_step: 16,
    row_step: points.length * 16,
    is_dense: true,
    fields: ["x", "y", "z", "velocity"].map((name, i) => ({
      name,
      offset: i * 4,
      datatype: PointFieldType.FLOAT32,
      count: 1,
    })),
    data: new Uint8Array(buffer, 0, values.length * 4),
  };
}

function setup(settings: Record<string, unknown>) {
  const transformTree = new TransformTree();
  transformTree.addTransform("base_link", "map", 0n, Transform.Identity());
  const errors = {
    add: vi.fn(),
    addToTopic: vi.fn(),
    remove: vi.fn(),
    removeFromTopic: vi.fn(),
    hasError: () => false,
  };
  const renderer = {
    settings: { errors, setNodesForKey: vi.fn() },
    normalizeFrameId: (frameId: string) => frameId,
    variables: new Map<string, unknown>(),
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    hud: {},
    queueAnimationFrame: vi.fn(),
    config: {
      topics: { [topic]: { visible: true, colorMode: "flat", ...settings } } as Record<
        string,
        Record<string, unknown>
      >,
    },
    updateConfig: (fn: (draft: unknown) => void) => {
      fn(renderer.config);
    },
    topics: [],
    transformTree,
    fixedFrameId: "map",
  };
  const extension = new PointClouds(renderer as unknown as Renderer);
  const handler = extension.getSubscriptions()[0]!.subscription.handler;
  const event = (time: number, points = POINTS, options?: { isLarge: boolean }) => ({
    topic,
    schemaName: "sensor_msgs/PointCloud2",
    receiveTime: { sec: time, nsec: 0 },
    message: makeCloud(points, time, options),
    sizeInBytes: 0,
    recordId: `record:${time}`,
  });
  const play = (time: number, points?: Point[], options?: { isLarge: boolean }) => {
    handler(event(time, points, options));
    extension.startFrame(BigInt(time) * 1_000_000_000n, "map", "map");
  };
  const set = (key: string, value: unknown) => {
    extension.handleSettingsAction({
      action: "update",
      payload: { path: ["topics", topic, key], input: "string", value: value as string },
    });
    extension.startFrame(3_000_000_000n, "map", "map");
  };
  const renderable = () => extension.renderables.get(topic)!;
  const latest = () =>
    renderable().children[0]!.children.find((child) => child instanceof RasterPoints)!;
  const ring = () => renderable().children.find((child) => child instanceof DecayPointRing)!;
  /** The speed and sensor of the first `count` points and scans */
  const arrowsOf = (points: RasterPoints, count: number) => ({
    speeds: Array.from(points.speedArrows()!.speeds().subarray(0, count)),
    origin: Array.from(points.speedArrows()!.origins().array.slice(0, 3), (value) => value + 0),
  });
  return { extension, transformTree, errors, event, play, set, latest, ring, arrowsOf, renderable };
}

describe("speed arrows of point clouds", () => {
  it("draws none until they are switched on", () => {
    const { play, latest, set, arrowsOf } = setup({});
    play(1);
    expect(latest().speedArrows()).toBeUndefined();

    set("speedArrows", true);

    expect(arrowsOf(latest(), 2)).toEqual({ speeds: [5, -2], origin: [0, 0, 0] });
    const mesh = latest().children.find(({ name }) => name.endsWith(":speedArrows"));
    expect(mesh?.visible).toBe(true);

    set("speedArrows", false);
    expect(latest().children).not.toContain(mesh);
  });

  it("follows the messages, also ones with more points", () => {
    const { play, latest, arrowsOf } = setup({ speedArrows: true });
    play(1);
    play(
      2,
      [1, 2, 3, 4].map((velocity) => ({ x: 1, y: 1, z: 1, velocity })),
    );
    expect(arrowsOf(latest(), 4).speeds).toEqual([1, 2, 3, 4]);
  });

  it("reads another field or a computed one", () => {
    const { play, latest, set, arrowsOf } = setup({
      speedArrows: true,
      speedField: "x",
      computedFields: "away = 0 - velocity",
    });
    play(1);
    expect(arrowsOf(latest(), 2).speeds).toEqual([1, 3]);
    set("speedField", "away");
    expect(arrowsOf(latest(), 2).speeds).toEqual([-5, 2]);
  });

  it("starts at the sensor's frame at the time of each scan", () => {
    const { play, latest, ring, arrowsOf, transformTree } = setup({
      speedArrows: true,
      speedOriginFrame: "radar",
      decayTime: 10,
    });
    // Turned by 90° around z, and moved between the scans
    const turn: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    transformTree.addTransform(
      "radar",
      "base_link",
      1_000_000_000n,
      new Transform([2, 1, 0.5], turn),
    );
    transformTree.addTransform(
      "radar",
      "base_link",
      2_000_000_000n,
      new Transform([3, 1, 0.5], turn),
    );
    play(1);
    play(2);
    const expectOrigin = (points: RasterPoints, expected: number[]) => {
      for (const [axis, value] of arrowsOf(points, 1).origin.entries()) {
        expect(value).toBeCloseTo(expected[axis]!, 6);
      }
    };
    expectOrigin(latest(), [3, 1, 0.5]);
    expectOrigin(ring().points(), [2, 1, 0.5]);
  });

  it("says why there are none without the sensor's frame", () => {
    const { play, latest, errors, arrowsOf } = setup({
      speedArrows: true,
      speedOriginFrame: "radar",
    });
    play(1);
    expect(arrowsOf(latest(), 1).origin).toEqual([NaN, NaN, NaN]);
    expect(errors.add).toHaveBeenCalledWith(
      ["topics", topic],
      "MISSING_SENSOR_FRAME",
      expect.stringContaining("No speed arrows."),
    );
  });

  it("gives older scans their own speeds", () => {
    const { play, ring, set, arrowsOf } = setup({ decayTime: 10 });
    play(1);
    play(2, [{ x: 1, y: 0, z: 0, velocity: 7 }]);
    play(3);
    expect(ring().points().speedArrows()).toBeUndefined();

    set("speedArrows", true);
    expect(arrowsOf(ring().points(), 3).speeds).toEqual([5, -2, 7]);

    play(4);
    expect(arrowsOf(ring().points(), 5).speeds).toEqual([5, -2, 7, 5, -2]);

    set("speedField", "x");
    expect(arrowsOf(ring().points(), 5).speeds).toEqual([1, 3, 1, 1, 3]);
  });

  it("asks for messages that are no longer in memory", () => {
    const { extension, play, ring, set, arrowsOf, event, renderable } = setup({ decayTime: 10 });
    play(1, POINTS, { isLarge: true });
    play(2);
    expect(renderable().needsHistory()).toBe(false);

    set("speedArrows", true);
    expect(arrowsOf(ring().points(), 2).speeds).toEqual([NaN, NaN]);
    expect(renderable().needsHistory()).toBe(true);

    extension.addHistoricalMessage(event(1), { onlyHeld: true });
    expect(arrowsOf(ring().points(), 2).speeds).toEqual([5, -2]);
    expect(renderable().needsHistory()).toBe(false);
  });

  it("removes the old arrows of a scan whose message is gone when the field changes", () => {
    const { extension, play, ring, set, arrowsOf, event } = setup({
      decayTime: 10,
      speedArrows: true,
    });
    play(1, POINTS, { isLarge: true });
    play(2);
    extension.addHistoricalMessage(event(1), { onlyHeld: true });
    expect(arrowsOf(ring().points(), 2).speeds).toEqual([5, -2]);

    set("speedField", "x");
    expect(arrowsOf(ring().points(), 2).speeds).toEqual([NaN, NaN]);

    extension.addHistoricalMessage(event(1), { onlyHeld: true });
    expect(arrowsOf(ring().points(), 2).speeds).toEqual([1, 3]);
  });

  it("says why older scans have none while there is no latest one", () => {
    const { extension, errors, event } = setup({
      decayTime: 10,
      speedArrows: true,
      speedOriginFrame: "radar",
    });
    extension.addHistoricalMessage(event(1));
    extension.startFrame(2_000_000_000n, "map", "map");
    expect(errors.add).toHaveBeenCalledWith(
      ["topics", topic],
      "MISSING_SENSOR_FRAME",
      expect.stringContaining("No speed arrows."),
    );
  });

  it("keeps the arrows of older scans when a cloud has no speed or nothing at all", () => {
    const { extension, play, ring, arrowsOf, event } = setup({ decayTime: 10, speedArrows: true });
    play(1);
    play(2);
    const arrows = ring().points().speedArrows();
    const empty = event(3);
    empty.message = { ...empty.message, width: 0, fields: [], data: new Uint8Array(0) };
    extension.getSubscriptions()[0]!.subscription.handler(empty);
    extension.startFrame(3_000_000_000n, "map", "map");

    expect(ring().points().speedArrows()).toBe(arrows);
    expect(arrowsOf(ring().points(), 4).speeds).toEqual([5, -2, 5, -2]);
  });

  it("computes speeds in another frame once its transform is there", () => {
    const { extension, play, latest, ring, arrowsOf, transformTree, errors } = setup({
      decayTime: 10,
      speedArrows: true,
      speedField: "away",
      computedFields: 'away = .in("radar").x',
    });
    play(1);
    play(2);
    expect(arrowsOf(latest(), 2).speeds).toEqual([NaN, NaN]);
    expect(errors.add).toHaveBeenCalledWith(
      ["topics", topic],
      "MISSING_SENSOR_FRAME",
      expect.any(String),
    );

    transformTree.addTransform("radar", "base_link", 0n, new Transform([1, 0, 0], [0, 0, 0, 1]));
    extension.startFrame(2_000_000_000n, "map", "map");
    extension.startFrame(2_000_000_000n, "map", "map");
    expect(arrowsOf(latest(), 2).speeds).toEqual([0, 2]);
    expect(arrowsOf(ring().points(), 2).speeds).toEqual([0, 2]);
  });
});
