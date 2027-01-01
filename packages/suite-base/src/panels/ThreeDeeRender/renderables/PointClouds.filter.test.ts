// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { PointCloud2, PointFieldType } from "@digitalis/suite-base/panels/ThreeDeeRender/ros";

import { Transform, TransformTree } from "../transforms";
import { PointClouds } from "./PointClouds";
import { createColorRamp } from "./pointClouds/ColorRamps";
import { DecayPointRing } from "./pointClouds/DecayPointRing";
import { RasterPoints } from "./pointClouds/RasterPoints";
import type { PointsRenderable } from "./pointExtensionUtils";

const mode = vi.hoisted(() => ({ onGpu: true }));

// If a shader can't read any field, every filter runs on the CPU, as it does for those a shader can't do
vi.mock(import("./pointClouds/pointFilter"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    shaderFieldsOf: (columns) =>
      mode.onGpu
        ? original.shaderFieldsOf(columns)
        : new Map(Array.from(columns.keys(), (name) => [name, undefined])),
  };
});

const topic = "/lidar";
const POINTS = [
  { x: 1, y: 0, z: 0, intensity: 5 },
  { x: 3, y: 4, z: 1, intensity: 20 },
  { x: -1, y: 0, z: 2, intensity: 30 },
  { x: 8, y: 1, z: 3, intensity: 40 },
];

function makeCloud(points = POINTS): PointCloud2 {
  const data = new Uint8Array(new Float32Array(points.flatMap((p) => Object.values(p))).buffer);
  return {
    header: { stamp: { sec: 0, nsec: 0 }, frame_id: "lidar", seq: 0 },
    height: 1,
    width: points.length,
    is_bigendian: false,
    point_step: 16,
    row_step: points.length * 16,
    is_dense: true,
    fields: ["x", "y", "z", "intensity"].map((name, i) => ({
      name,
      offset: i * 4,
      datatype: PointFieldType.FLOAT32,
      count: 1,
    })),
    data,
  };
}

function setup(settings: Record<string, unknown>, { onGpu = false } = {}) {
  mode.onGpu = onGpu;
  const transformTree = new TransformTree();
  const errors = { add: vi.fn(), addToTopic: vi.fn(), remove: vi.fn(), removeFromTopic: vi.fn() };
  const listeners = new Map<string, () => void>();
  const renderer = {
    settings: { errors, setNodesForKey: vi.fn() },
    normalizeFrameId: (frameId: string) => frameId,
    variables: new Map<string, unknown>(),
    on: (name: string, listener: () => void) => listeners.set(name, listener),
    off: vi.fn(),
    emit: vi.fn(),
    hud: {},
    queueAnimationFrame: vi.fn(),
    config: {
      topics: {
        [topic]: { visible: true, colorMode: "flat", colorField: "intensity", ...settings },
      } as Record<string, Record<string, unknown>>,
    },
    updateConfig: (fn: (draft: unknown) => void) => {
      fn(renderer.config);
    },
    topics: [],
    transformTree,
    fixedFrameId: "map",
  };
  const extension = new PointClouds(renderer as unknown as Renderer);
  const event = (id: number, points?: typeof POINTS) => ({
    topic,
    schemaName: "sensor_msgs/PointCloud2",
    receiveTime: { sec: id, nsec: 0 },
    message: makeCloud(points),
    sizeInBytes: 0,
    recordId: `record:${id}`,
  });
  const handler = extension.getSubscriptions()[0]!.subscription.handler;
  const play = (id: number, points?: typeof POINTS) => {
    handler(event(id, points));
  };
  const setFilter = (value: string | undefined) => {
    extension.handleSettingsAction({
      action: "update",
      payload: { path: ["topics", topic, "pointFilter"], input: "messagepath", value },
    });
  };
  const setComputed = (value: string) => {
    extension.handleSettingsAction({
      action: "update",
      payload: { path: ["topics", topic, "computedFields"], input: "string", value },
    });
  };
  const setVariable = (name: string, value: unknown) => {
    renderer.variables = new Map(renderer.variables).set(name, value);
    listeners.get("variablesChange")!();
  };
  const renderable = () => extension.renderables.get(topic)!;
  const latest = () => renderable().children[0] as PointsRenderable;
  const points = () => {
    latest().syncPoints();
    return latest().children.find((child) => child instanceof RasterPoints)!;
  };
  /** Which points of the latest scan are drawn */
  const visible = () => {
    const mask = points().maskAttribute()?.array;
    return POINTS.map((_, i) => i).filter(
      (i) => mask == undefined || (mask[i >> 5]! & (1 << (i & 31))) !== 0,
    );
  };
  const ring = () => renderable().children.find((child) => child instanceof DecayPointRing)!;
  /** Which points of each older scan are drawn */
  const visibleOlder = () => {
    ring().updateFilter(Infinity); // frames do this in steps
    const slots = new Uint16Array(ring().points().slotAttribute()!.array.buffer);
    const hidden = 2000; // DECAY_HISTORY_LIMITS.maxEntries or free
    return Array.from({ length: ring().scanCount() }, (_, scan) => {
      const all = Array.from(slots.subarray(scan * POINTS.length, (scan + 1) * POINTS.length));
      const slot = Math.min(...all);
      return all.flatMap((s, i) => (s === slot && s < hidden ? [i] : []));
    });
  };
  /** One frame of the panel */
  const frame = () => {
    renderable().startFrame(0n, "map", "map");
  };
  return {
    extension,
    emit: renderer.emit,
    errors,
    transformTree,
    frame,
    event,
    play,
    setFilter,
    setComputed,
    setVariable,
    config: () => renderer.config.topics[topic],
    latest,
    points,
    visible,
    visibleOlder,
    ring,
  };
}

describe("point filter", () => {
  it("costs nothing without a filter", () => {
    const { play, points, visible } = setup({});
    play(1);
    expect(points().maskAttribute()).toBeUndefined();
    expect(visible()).toEqual([0, 1, 2, 3]);
  });

  it("draws only matching points, and a changed number uploads only which ones", () => {
    const { play, setFilter, points, visible, latest } = setup({
      pointFilter: "{intensity>10}{z<3}",
    });
    play(1);
    expect(visible()).toEqual([1, 2]);
    const version = points().version();
    const { position, color } = latest().geometry.attributes;
    const uploaded = [position!.version, color!.version];

    setFilter("{intensity>25}{z<3}");
    expect(visible()).toEqual([2]);
    expect([position!.version, color!.version]).toEqual(uploaded);
    expect(points().version()).toBe(version); // the same shaders

    setFilter("{@norm<2}");
    expect(visible()).toEqual([0]);
    setFilter("");
    expect(visible()).toEqual([0, 1, 2, 3]);
    expect(points().maskAttribute()).toBeUndefined();
  });

  it("filters each new scan", () => {
    const { play, visible } = setup({ pointFilter: "{intensity>10}" });
    play(1);
    play(2, [...POINTS].reverse());
    expect(visible()).toEqual([0, 1, 2]);
  });

  it("keeps the last valid filter while another one is typed", () => {
    const { play, setFilter, visible, errors } = setup({ pointFilter: "{intensity>10}" });
    play(1);
    for (const text of ["{intensity>}", "{intens>10}", "{intensity - 1}", "nonsense", "{z>TOP}"]) {
      setFilter(text);
      expect(visible()).toEqual([1, 2, 3]);
    }
    expect(errors.add).toHaveBeenCalledTimes(5);
    setFilter("{z>2}");
    expect(visible()).toEqual([3]);
  });

  it("follows variables", () => {
    const { play, setVariable, visible } = setup({ pointFilter: "{intensity>$min}" });
    play(1);
    expect(visible()).toEqual([]);
    setVariable("min", 25);
    expect(visible()).toEqual([2, 3]);
  });

  it("counts a hidden point as gone, and leaves it out of the bounds", () => {
    const { play, latest, points } = setup({ pointFilter: "{x<5}" });
    play(1);
    expect(latest().partPose(3)).toBe("gone");
    expect(latest().partPose(1)).toMatchObject({ position: { x: 3, y: 4, z: 1 } });
    const box = new THREE.Box3();
    const drawn = points();
    (drawn.userData.computeBounds as (box: THREE.Box3) => void)(box);
    expect(box.max.toArray()).toEqual([3, 4, 2]);
  });

  it("filters decay scans, also when the filter changes", () => {
    const { play, setFilter, visibleOlder, visible } = setup({
      decayTime: 100,
      pointFilter: "{intensity>10}",
    });
    play(1);
    play(2);
    play(3);
    expect(visibleOlder()).toEqual([
      [1, 2, 3],
      [1, 2, 3],
    ]);
    setFilter("{intensity>25}");
    expect(visible()).toEqual([2, 3]);
    expect(visibleOlder()).toEqual([
      [2, 3],
      [2, 3],
    ]);
    setFilter(undefined);
    expect(visibleOlder()).toEqual([
      [0, 1, 2, 3],
      [0, 1, 2, 3],
    ]);
  });

  it("filters kept decay scans by any field, without reading them again", () => {
    const { extension, play, setFilter, visibleOlder } = setup({ decayTime: 100 });
    play(1);
    play(2);
    setFilter("{x>2}");
    expect(visibleOlder()).toEqual([[1, 3]]);
    setFilter("{intensity>25}");
    expect(visibleOlder()).toEqual([[2, 3]]);
    expect(extension.needsHistoryOf(topic)).toBe(false);
  });

  it.each([
    "{@norm>1 and intensity>10}",
    "{@norm<2 or intensity>35}",
    "{not (@norm<2 or intensity<25)}",
    "{@sum(x, intensity)>30}",
    "{@max(x, y)>3}",
    "{@norm>1}{intensity<35}",
    "{x>0 and intensity>10}",
  ])("shows the same points of older scans as of the latest one with %s", (filter) => {
    const { play, setFilter, visible, visibleOlder } = setup({ decayTime: 100 });
    play(1);
    play(2);
    setFilter(filter);
    expect(visible().length).toBeGreaterThan(0);
    expect(visible().length).toBeLessThan(POINTS.length);
    expect(visibleOlder()).toEqual([visible()]);
  });

  it("draws stixels only for matching points", () => {
    const { play, extension, setFilter } = setup({ stixelsEnabled: true, pointFilter: "{z>1}" });
    play(1);
    const lengths = () => {
      const stixels = extension.renderables.get(topic)!.children[1] as unknown as PointsRenderable;
      const { array } = stixels.geometry.attributes.position!;
      return POINTS.map((_, i) => array[i * 6 + 2]! - array[i * 6 + 5]!);
    };
    expect(lengths()).toEqual([0, 0, 2, 3]);
    setFilter("{z<=1}");
    expect(lengths()).toEqual([0, 1, 0, 0]);
  });

  describe("on the GPU", () => {
    const onGpu = { onGpu: true };

    it("uploads only the fields it reads, once per scan", () => {
      const { play, setFilter, points } = setup({ pointFilter: "{intensity>10}{z<3}" }, onGpu);
      play(1);
      expect(points().queuedFilter()).toEqual([{ start: 0, count: 4, showsAll: false }]);
      const fields = points().filterFields()!;
      expect(Array.from(new Float32Array(fields.buffer).subarray(0, 4))).toEqual([5, 20, 30, 40]);
      fields.fill(7);
      setFilter("{intensity>25}{z<3}");
      expect(points().filterFields()).toBe(fields);
      expect(fields[0]).toBe(7);
      play(2);
      expect(points().filterFields()).toBe(fields);
      expect(fields[0]).not.toBe(7);
      setFilter("{@norm<2}");
      expect(points().filterFields()).toBeUndefined();
    });

    it("counts a hidden point as gone, and leaves it out of the bounds", () => {
      const { play, latest, points } = setup({ pointFilter: "{x<5}" }, onGpu);
      play(1);
      expect(latest().partPose(3)).toBe("gone");
      expect(latest().partPose(1)).toMatchObject({ position: { x: 3, y: 4, z: 1 } });
      const box = new THREE.Box3();
      (points().userData.computeBounds as (box: THREE.Box3) => void)(box);
      expect(box.max.toArray()).toEqual([3, 4, 2]);
    });

    it("stays on the CPU for what a shader can't do, and for stixels", () => {
      const { play, setFilter, points, visible } = setup({ pointFilter: "{x.@sin>0}" }, onGpu);
      play(1);
      expect(points().queuedFilter()).toEqual([]);
      expect(visible()).toEqual([0, 1, 3]);
      setFilter("{x>2}");
      expect(points().queuedFilter()).toHaveLength(1);
      setFilter("");
      expect(points().maskAttribute()).toBeUndefined();

      const stixels = setup({ pointFilter: "{x>2}", stixelsEnabled: true }, onGpu);
      stixels.play(1);
      expect(stixels.points().queuedFilter()).toEqual([]);
      expect(stixels.visible()).toEqual([1, 3]);
    });

    it("moves to the CPU and back for a filter that a shader can't do", () => {
      const settings = { pointFilter: "{intensity>25}", decayTime: 100 };
      const { play, setFilter, visible, visibleOlder, points } = setup(settings, onGpu);
      play(1);
      play(2);
      setFilter("{intensity.@sin>0}");
      expect(points().queuedFilter()).toEqual([]);
      expect(visible()).toEqual([1, 3]);
      expect(visibleOlder()).toEqual([[1, 3]]);
      setFilter("{intensity>25}");
      expect(points().queuedFilter()).toHaveLength(1);
      expect(visibleOlder()).toEqual([[0, 1, 2, 3]]); // the slots no longer hide any
    });
  });
});

describe.each([true, false])("another frame (GPU: %s)", (onGpu) => {
  const MISSING = "MISSING_FILTER_FRAME";
  const text = '{@in("map").z>2.5}';
  /** The sensor is `height` above the map at `second` */
  const raise = ({ transformTree }: ReturnType<typeof setup>, second: number, height: number) => {
    const place = new Transform([0, 0, height], [0, 0, 0, 1]);
    transformTree.addTransform("lidar", "map", BigInt(second) * 1_000_000_000n, place);
  };
  const visible = ({ points }: ReturnType<typeof setup>) => {
    const mask = points().visiblePoints();
    return POINTS.map((_, i) => i).filter((i) => mask == undefined || (mask[0]! & (1 << i)) !== 0);
  };

  it("filters by the position there, and follows its transform", () => {
    const test = setup({ pointFilter: text }, { onGpu });
    raise(test, 0, 1);
    test.play(1);
    expect(visible(test)).toEqual([2, 3]);
    expect(test.points().queuedFilter()).toHaveLength(onGpu ? 1 : 0);
    test.transformTree.clear();
    raise(test, 0, 2);
    test.frame();
    expect(visible(test)).toEqual([1, 2, 3]);
    test.setFilter('{@in("map").@norm(x, y)<2}');
    expect(visible(test)).toEqual([0, 2]);
  });

  it("shows all points and says why while the transform is missing", () => {
    const test = setup({ pointFilter: text }, { onGpu });
    test.play(1);
    test.frame();
    expect(visible(test)).toEqual([0, 1, 2, 3]);
    expect(test.errors.add).toHaveBeenCalledWith(
      ["topics", topic],
      MISSING,
      expect.stringMatching(/^in\("map"\) not applied, so all points show\. Missing transform /),
    );
    raise(test, 0, 0);
    test.frame();
    expect(visible(test)).toEqual([3]);
    expect(test.errors.remove).toHaveBeenLastCalledWith(["topics", topic], MISSING);
  });

  it("reads older stixels again once the transform they were missing is there", () => {
    const settings = { pointFilter: text, stixelsEnabled: true, decayTime: 100 };
    const test = setup(settings, { onGpu });
    test.play(1);
    test.play(2);
    test.frame();
    const needsHistory = () => test.extension.needsHistoryOf(topic);
    const readOlder = (id: number, options?: { onlyHeld: boolean }) => {
      const { message, receiveTime, recordId } = test.event(id);
      const layer = test.extension.renderables.get(topic)!;
      const time = BigInt(receiveTime.sec) * 1_000_000_000n;
      const { settings: current } = layer.userData;
      layer.addOlderScan(message, current, time, recordId, undefined, message, options);
      test.frame();
    };
    readOlder(0, { onlyHeld: true });
    expect(needsHistory()).toBe(false);
    raise(test, 0, 0);
    test.frame();
    expect(needsHistory()).toBe(true);
    test.frame();
    expect(test.emit.mock.calls).toEqual([["historyNeeded", expect.anything()]]);
    readOlder(0); // of a read that began before
    expect(needsHistory()).toBe(true);
    readOlder(1, { onlyHeld: true });
    expect(needsHistory()).toBe(false);
  });

  it("takes the frame from a variable", () => {
    const test = setup({ pointFilter: "{@in($frame).z>2.5}" }, { onGpu });
    raise(test, 0, 1);
    test.setVariable("frame", "map");
    test.play(1);
    expect(visible(test)).toEqual([2, 3]);
    test.setVariable("frame", "lidar");
    expect(visible(test)).toEqual([3]);
  });

  it("colors by it and shows it, and follows its transform", () => {
    const settings = {
      colorMode: "colormap",
      colorMap: "turbo",
      minValue: 0,
      maxValue: 10,
      explicitAlpha: 1,
    };
    const colors = (test: ReturnType<typeof setup>) =>
      Array.from(test.latest().geometry.attributes.color!.array.slice(0, POINTS.length * 4));
    const test = setup(
      { ...settings, colorField: "height", computedFields: 'height = @in("map").z' },
      { onGpu },
    );
    raise(test, 0, 1);
    test.play(1);
    expect(test.latest().instanceDetails(3)).toMatchObject({ z: 3, height: 4 });
    const direct = setup({ ...settings, colorField: "z" });
    direct.play(
      1,
      POINTS.map((point) => ({ ...point, z: point.z + 1 })),
    );
    expect(new Set(colors(direct)).size).toBeGreaterThan(1);
    expect(colors(test)).toEqual(colors(direct));
    test.transformTree.clear();
    raise(test, 0, 0);
    test.frame();
    direct.play(2);
    expect(colors(test)).toEqual(colors(direct));
  });
});

it("filters and colors each decay scan by where it was at its own time", () => {
  const settings = { colorMode: "colormap", minValue: 0, maxValue: 10, decayTime: 100 };
  const second = 1_000_000_000n;
  const at = (z: number) => POINTS.map((point) => ({ ...point, z }));
  const play = (test: ReturnType<typeof setup>, heights: number[]) => {
    for (const [i, height] of heights.entries()) {
      const { message, ...event } = test.event(i, at(height));
      message.header.stamp.sec = i;
      test.extension.getSubscriptions()[0]!.subscription.handler({ ...event, message });
    }
    test.frame();
  };
  const olderColors = ({ ring }: ReturnType<typeof setup>) => {
    const words = ring().points().colorAttribute().array;
    return [words[0], words[POINTS.length]];
  };

  const test = setup({
    ...settings,
    colorField: "height",
    computedFields: 'height = @in("map").z',
  });
  const raise = (time: bigint, height: number) => {
    const place = new Transform([0, 0, height], [0, 0, 0, 1]);
    test.transformTree.addTransform("lidar", "map", time * second, place);
  };
  raise(0n, 1);
  raise(1n, 5);
  raise(2n, 9);
  play(test, [0, 0, 0]);
  const direct = setup({ ...settings, colorField: "z" });
  play(direct, [1, 5, 9]);
  expect(new Set(olderColors(direct)).size).toBe(2);
  expect(olderColors(test)).toEqual(olderColors(direct));
  test.setFilter("{height<3}");
  expect(test.visible()).toEqual([]);
  expect(test.visibleOlder()).toEqual([[0, 1, 2, 3], []]);

  // A correction of the past reaches the scan it is about, colors too
  raise(1n, 2);
  test.frame();
  expect(test.visibleOlder()).toEqual([
    [0, 1, 2, 3],
    [0, 1, 2, 3],
  ]);
  test.frame(); // colors follow in the next frame
  const corrected = setup({ ...settings, colorField: "z" });
  play(corrected, [1, 2, 9]);
  expect(olderColors(test)).toEqual(olderColors(corrected));
});

describe("computed fields", () => {
  const colors = (test: ReturnType<typeof setup>) => {
    const { settings } = test.extension.renderables.get(topic)!.userData;
    test.latest().updateRamp(createColorRamp(settings), undefined);
    const drawn = test
      .points()
      .drawnColors()
      .slice(0, POINTS.length * 4);
    return Array.from(new Uint32Array(drawn.buffer));
  };

  it.each([false, true])("filters by them (GPU: %s)", (onGpu) => {
    const settings = { computedFields: "distance = @norm", decayTime: 10 };
    const test = setup(settings, { onGpu });
    test.play(1);
    test.setFilter("{distance<3}");
    expect(test.points().visiblePoints()?.[0]).toBe(0b0101);
    expect(test.errors.add).not.toHaveBeenCalled();
    test.setComputed("distance = x.@abs");
    test.setFilter("{distance>=3}");
    expect(test.points().visiblePoints()?.[0]).toBe(0b1010);
    // The filter stays the same text while what it reads changes
    test.setComputed("distance = z");
    expect(test.points().visiblePoints()?.[0]).toBe(0b1000);
  });

  it.each([false, true])(
    "uses numbers of the whole scan, for older ones too (GPU: %s)",
    (onGpu) => {
      const test = setup(
        {
          computedFields: "above = z - (/lidar.points[:].z).@min; double = above * $factor",
          pointFilter: "{above<1.5 and double<3 and intensity>x}",
          decayTime: 10,
        },
        { onGpu },
      );
      test.setVariable("factor", 2);
      test.play(1);
      test.play(
        2,
        POINTS.map((point) => ({ ...point, z: 10 - point.z })),
      );
      expect(test.errors.add).not.toHaveBeenCalled();
      expect(test.visible()).toEqual([2, 3]);
      expect(test.latest().instanceDetails(0)).toMatchObject({ above: 3, double: 6 });
      expect(test.visibleOlder()).toEqual([[0, 1]]);
      test.setVariable("factor", 4);
      expect(test.visibleOlder()).toEqual([[0]]);
    },
  );

  it("colors by an expression, like by a field with the same numbers", () => {
    const color = { colorMode: "colormap", colorMap: "turbo" };
    const byField = setup({ ...color, colorField: "z" });
    byField.play(1);
    const byComputed = setup({
      ...color,
      colorField: "height",
      computedFields: "height = (z - 3) * 2",
    });
    byComputed.play(1);
    expect(colors(byComputed)).toEqual(colors(byField));
    byComputed.setComputed("height = (z - 3) * -2");
    expect(colors(byComputed)).not.toEqual(colors(byField));
  });

  it("colors by them, like by a field with the same numbers", () => {
    const color = { colorMode: "colormap", colorMap: "turbo" };
    const byField = setup({ ...color, colorField: "z" });
    byField.play(1);
    const byComputed = setup({
      ...color,
      colorField: "height",
      computedFields: "height = z.@mul($scale)",
    });
    byComputed.setVariable("scale", 2);
    byComputed.play(1);
    expect(new Set(colors(byField)).size).toBe(4);
    expect(colors(byComputed)).toEqual(colors(byField));
    byComputed.setVariable("scale", -1);
    expect(colors(byComputed)).not.toEqual(colors(byField));
  });

  it("shows them with the other values of a point", () => {
    const test = setup({ computedFields: "distance = @norm; distance.@mul(2)" });
    test.play(1);
    expect(test.latest().instanceDetails(0)).toEqual({
      ...POINTS[0],
      distance: 1,
      "distance.@mul(2)": 2,
    });
  });

  it("keeps coloring by one while it is edited", () => {
    const test = setup({
      colorMode: "colormap",
      colorField: "z.@mul(2)",
      computedFields: "z.@mul(2)",
    });
    test.play(1);
    for (const text of ["z.@mul(", "z.@mul(3)", "height = z.@mul(3)"]) {
      test.setComputed(text);
    }
    expect(test.config()).toMatchObject({ colorField: "height" });
  });

  it("reports a wrong one and keeps the others", () => {
    const test = setup({ computedFields: "distance = @norm; bad = nope" });
    test.play(1);
    expect(test.errors.add).toHaveBeenCalledWith(
      ["topics", topic],
      "INVALID_COMPUTED_FIELD",
      "bad: No such field: nope",
    );
    expect(test.latest().instanceDetails(0)).toEqual({ ...POINTS[0], distance: 1 });
    test.setComputed("distance = @norm");
    expect(test.errors.remove).toHaveBeenCalledWith(["topics", topic], "INVALID_COMPUTED_FIELD");
  });
});
