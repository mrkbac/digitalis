// SPDX-License-Identifier: MPL-2.0

import { fromNanoSec, toNanoSec } from "@foxglove/rostime";

import type { DynamicBufferGeometry } from "@digitalis/suite-base/panels/ThreeDeeRender/DynamicBufferGeometry";
import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { LAYER_SELECTED } from "@digitalis/suite-base/panels/ThreeDeeRender/layers";
import { PointFieldType } from "@digitalis/suite-base/panels/ThreeDeeRender/ros";
import { Transform, TransformTree } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { LaserScans } from "./LaserScans";
import { PointClouds } from "./PointClouds";
import { KeptSources } from "./pointClouds/ScanSource";

const TOPIC = "/points";
const SEC = 1_000_000_000n;
const noop = () => {};

function cloud(i: number): MessageEvent {
  // Some are received together
  const receiveTime = fromNanoSec((BigInt(i - (i % 7 === 0 ? 1 : 0)) * SEC) / 10n);
  const data = new Uint8Array(new Float32Array([i, 0, 0, 1, i, 0]).buffer);
  return {
    topic: TOPIC,
    schemaName: "sensor_msgs/PointCloud2",
    receiveTime,
    sizeInBytes: data.length,
    recordId: `1:${i}`,
    message: {
      header: { stamp: receiveTime, frame_id: "lidar" },
      height: 1,
      width: 2,
      is_bigendian: false,
      point_step: 12,
      row_step: 24,
      is_dense: true,
      fields: ["x", "y", "z"].map((name, f) => ({
        name,
        offset: f * 4,
        datatype: PointFieldType.FLOAT32,
        count: 1,
      })),
      data,
    },
  };
}

function laser(i: number): MessageEvent {
  const event = cloud(i);
  return {
    ...event,
    schemaName: "sensor_msgs/LaserScan",
    message: {
      header: { stamp: event.receiveTime, frame_id: "lidar" },
      angle_min: 0,
      angle_max: 1,
      angle_increment: 1,
      range_min: 0,
      range_max: 1000,
      ranges: new Float32Array([i + 1, 2]),
      intensities: new Float32Array([1, 2]),
    },
  };
}

function set(
  { renderer, layer }: ReturnType<typeof createScene>,
  field: string,
  value: string | number,
) {
  renderer.updateConfig = (update) => {
    const config = structuredClone(renderer.config);
    update(config as never);
    renderer.config = config;
  };
  layer.handleSettingsAction({
    action: "update",
    payload:
      typeof value === "number"
        ? { path: ["topics", TOPIC, field], input: "number", value }
        : { path: ["topics", TOPIC, field], input: "rgba", value },
  });
}

/** A layer with the player and the panel's reads around it */
function createScene(
  Layer: typeof PointClouds | typeof LaserScans,
  recording: readonly MessageEvent[],
  settings: Record<string, unknown> = {},
) {
  const afterDraw: { dispose: () => void }[] = [];
  const transformTree = new TransformTree();
  transformTree.addTransform("lidar", "map", 0n, new Transform([0, 0, 0], [0, 0, 0, 1]));
  const renderer = {
    settings: {
      errors: {
        add: noop,
        addToTopic: noop,
        remove: noop,
        removeFromTopic: noop,
        hasError: () => false,
      },
      setNodesForKey: noop,
    },
    normalizeFrameId: (frameId: string) => frameId,
    variables: new Map(),
    on: noop,
    off: noop,
    hud: {},
    topics: [],
    config: {
      topics: {
        [TOPIC]: {
          visible: true,
          decayTime: 3,
          colorMode: "flat",
          colorField: "intensity",
          ...settings,
        },
      },
    },
    currentTime: 0n,
    hasSkippedMessages: false,
    isReadingTransforms: false,
    fixedFrameId: "map",
    transformTree,
    queueAnimationFrame: noop,
    disposeAfterDraw: (object: { dispose: () => void }) => afterDraw.push(object),
  } as unknown as Renderer;
  const layer = new Layer(renderer);
  const handler = layer.getSubscriptions()[0]!.subscription.handler;
  const timeOf = (event: MessageEvent) => toNanoSec(event.receiveTime);
  let readCount = 0;

  const frame = () => {
    layer.startFrame(renderer.currentTime, "map", "map");
    for (const object of afterDraw.splice(0)) {
      object.dispose();
    }
  };
  const play = (to: bigint) => {
    for (const event of recording) {
      if (timeOf(event) > renderer.currentTime && timeOf(event) <= to) {
        handler(event as never);
      }
    }
    renderer.currentTime = to;
    frame();
  };
  /** `readLimit`: how many messages are read back before the next seek stops the read */
  const seek = (to: bigint, readLimit = Infinity) => {
    renderer.currentTime = to;
    layer.keepHistory();
    renderer.hasSkippedMessages = false;
    layer.removeAllRenderables();
    const latest = recording.findLast((event) => timeOf(event) <= to);
    if (latest) {
      handler(latest as never);
    }
    frame();
    const decay = (renderer.config.topics[TOPIC] as { decayTime: number }).decayTime;
    const from = to - BigInt(decay) * SEC;
    let left = readLimit;
    for (const span of layer.heldHistory(TOPIC, { from, to }).missing) {
      let next = span.from;
      for (const event of recording) {
        const time = timeOf(event);
        if (time < span.from || time > span.to) {
          continue;
        }
        if (left-- <= 0) {
          frame();
          return;
        }
        readCount++;
        layer.addHistoricalMessage(event);
        layer.coverHistory(TOPIC, { from: next, to: time - 1n });
        next = time;
      }
      layer.coverHistory(TOPIC, { from: next, to: span.to });
    }
    frame();
  };
  const shown = () => {
    const renderable = layer.renderables.get(TOPIC);
    const ring = renderable?.decayRing();
    return {
      latest: renderable?.userData.recordId,
      count: ring?.scanCount() ?? 0,
      older: recording.flatMap(({ recordId }) =>
        ring?.holdsRecord(recordId!) === true ? [recordId] : [],
      ),
    };
  };
  /** Reads the decay time again for a changed setting, as the panel does */
  const refresh = ({ onlyHeld = true } = {}) => {
    const decay = (renderer.config.topics[TOPIC] as { decayTime: number }).decayTime;
    for (const event of recording) {
      const time = timeOf(event);
      if (time >= renderer.currentTime - BigInt(decay) * SEC && time <= renderer.currentTime) {
        layer.addHistoricalMessage(event, { onlyHeld });
      }
    }
    frame();
  };
  /** Each older point and its color, once all scans had their turn */
  const colors = () => {
    while (layer.renderables.get(TOPIC)!.decayRing()!.colorsPending()) {
      frame();
    }
    const points = layer.renderables.get(TOPIC)!.decayRing()!.points();
    const slots = new Uint16Array(points.slotAttribute()!.array.buffer);
    const positions = points.positionAttribute().array;
    const words = new Uint32Array(points.drawnColors().slice().buffer);
    return Array.from(slots, (slot, i) =>
      slot === 65535 ? "" : `${positions.slice(i * 3, i * 3 + 3).join()} ${words[i]!.toString(16)}`,
    )
      .filter((text) => text !== "")
      .sort();
  };
  const reads = () => {
    const count = readCount;
    readCount = 0;
    return count;
  };
  return { renderer, layer, play, seek, shown, reads, frame, refresh, colors };
}

describe.each([
  ["point clouds", PointClouds, cloud],
  ["laser scans", LaserScans, laser],
] as const)("decay history of %s through seeks", (_name, Layer, message) => {
  const recording = Array.from({ length: 300 }, (_, i) => message(i));

  function expectSameAsNew(
    scene: ReturnType<typeof createScene>,
    messages: readonly MessageEvent[] = recording,
  ) {
    const fresh = createScene(Layer, messages);
    fresh.seek(scene.renderer.currentTime);
    expect(scene.shown()).toEqual(fresh.shown());
  }

  it("reads only the scans that weren't there before", () => {
    const scene = createScene(Layer, recording);
    scene.seek(10n * SEC);
    expect(scene.reads()).toBeGreaterThan(29);

    scene.seek(9n * SEC);
    expectSameAsNew(scene);
    expect(scene.reads()).toBeLessThan(13);

    scene.play(12n * SEC);
    scene.seek(11n * SEC);
    expectSameAsNew(scene);
    expect(scene.reads()).toBeLessThan(13);

    scene.seek(25n * SEC);
    expectSameAsNew(scene);
    expect(scene.reads()).toBeGreaterThan(29);
  });

  it("shows the same as without a history, whatever happened before", () => {
    let seed = 11;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    for (let round = 0; round < 25; round++) {
      const scene = createScene(Layer, recording);
      for (let step = 0; step < 12; step++) {
        const now = scene.renderer.currentTime;
        if (random(3) === 0) {
          scene.play(now + (BigInt(random(50)) * SEC) / 10n);
          continue;
        }
        const target = random(4) === 0 ? random(300) : Number((now * 10n) / SEC) + random(60) - 30;
        const time = (BigInt(Math.max(0, target)) * SEC) / 10n + BigInt(random(2));
        if (random(3) === 0) {
          scene.seek(time, random(20));
        } else {
          scene.seek(time);
          expectSameAsNew(scene);
        }
      }
    }
  });

  it("reads all again after playback left out messages", () => {
    const scene = createScene(
      Layer,
      recording.filter((_, i) => i < 100 || i % 4 === 0),
    );
    scene.seek(9n * SEC);
    scene.renderer.hasSkippedMessages = true;
    scene.play(12n * SEC);
    scene.reads();
    scene.seek(11n * SEC);
    // Only the span read at 9 s counts
    expect(scene.layer.heldHistory(TOPIC, { from: 0n, to: 11n * SEC }).missing).toEqual([
      { from: 0n, to: 8n * SEC - 1n },
    ]);
    expect(scene.reads()).toBeGreaterThan(4);
  });

  it("reads all again when the data source changed", () => {
    const scene = createScene(Layer, recording);
    scene.seek(10n * SEC);
    scene.reads();
    scene.renderer.topics = [];
    scene.seek(10n * SEC);
    expect(scene.reads()).toBeGreaterThan(29);
    expectSameAsNew(scene);
  });

  const map = { colorMode: "colormap", colorMap: "turbo", explicitAlpha: 1 };
  function expectColorsAsNew(
    scene: ReturnType<typeof createScene>,
    settings: Record<string, unknown>,
    messages = recording,
  ) {
    const fresh = createScene(Layer, messages, settings);
    fresh.seek(scene.renderer.currentTime);
    expect(scene.colors()).toEqual(fresh.colors());
    expect(new Set(scene.colors()).size).toBeGreaterThan(29);
  }

  it.each([
    ["flatColor", "#123456", {}],
    ["colorMode", "colormap", { ...map, colorMode: "flat" }],
    ["colorMap", "rainbow", map],
    ["maxValue", 250, map],
    ["explicitAlpha", 0.5, map],
  ])("colors all older scans again when %s changes", (field, value, before) => {
    const scene = createScene(Layer, recording, before);
    scene.seek(10n * SEC);
    const old = scene.colors();
    scene.reads();
    set(scene, field, value);
    scene.frame();
    expect(scene.colors()).not.toEqual(old);
    expectColorsAsNew(scene, { ...before, [field]: value });
    scene.seek(9n * SEC);
    expectColorsAsNew(scene, { ...before, [field]: value });
    expect(scene.reads()).toBeLessThan(13);
  });

  it.each([
    ["colorMap", "rainbow"],
    ["maxValue", 250],
  ])("keeps the highlight of a selected older scan when %s changes", (field, value) => {
    const scene = createScene(Layer, recording, map);
    scene.seek(10n * SEC);
    const ring = scene.layer.renderables.get(TOPIC)!.decayRing()!;
    const picked = ring.pickedPart(ring.points(), 0, Infinity);
    if (picked === "stale") {
      throw new Error("no scan");
    }
    const older = picked.renderable;
    older.layers.enable(LAYER_SELECTED);
    scene.frame();
    const before = older.children[0];
    expect(before).toBeDefined();
    set(scene, field, value);
    scene.frame();
    expect(older.children).toHaveLength(1);
    expect(older.children[0]).not.toBe(before);
  });

  it("colors scans from before a seek that comes right after the change", () => {
    const scene = createScene(Layer, recording);
    scene.seek(10n * SEC);
    set(scene, "flatColor", "#123456");
    scene.seek(9n * SEC);
    expectColorsAsNew(scene, { flatColor: "#123456" });
  });

  it.each([["with"], ["without"]])(
    "reads scans again to color them when their messages are gone, %s record IDs",
    (ids) => {
      const keep = vi.spyOn(KeptSources.prototype, "keep").mockImplementation(noop);
      const messages =
        ids === "with" ? recording : recording.map((event) => ({ ...event, recordId: undefined }));
      const before = { ...map, colorField: Layer === PointClouds ? "z" : "range" };
      const scene = createScene(Layer, messages, before);
      scene.seek(10n * SEC);
      const count = scene.shown().count;
      const old = scene.colors();
      set(scene, "colorMap", "rainbow");
      scene.frame();
      expect(scene.layer.needsHistoryOf(TOPIC)).toBe(false);
      expectColorsAsNew(scene, { ...before, colorMap: "rainbow" }, messages);
      set(scene, "colorMap", map.colorMap);
      scene.frame();
      set(scene, "colorField", "intensity");
      scene.frame();
      expect(scene.colors()).toEqual(old);
      expect(scene.layer.needsHistoryOf(TOPIC)).toBe(true);
      scene.refresh();
      expect(scene.layer.needsHistoryOf(TOPIC)).toBe(false);
      expect(scene.shown().count).toBe(count);
      expectColorsAsNew(scene, { ...map, colorField: "intensity" }, messages);
      keep.mockRestore();
    },
  );

  it("colors read-back scans without a latest one", () => {
    const colorsAfter = (before: Record<string, unknown>, change?: [string, string]) => {
      const scene = createScene(Layer, recording, before);
      scene.renderer.currentTime = 10n * SEC;
      scene.refresh({ onlyHeld: false });
      if (change) {
        set(scene, ...change);
        scene.frame();
      }
      return scene.colors();
    };
    const now = colorsAfter({}, ["flatColor", "#123456"]);
    expect(now).toHaveLength(60);
    expect(now).toEqual(colorsAfter({ flatColor: "#123456" }));
  });

  it("colors older scans when the latest one is invalid", () => {
    const invalid = message(101);
    Object.assign(invalid.message as object, { fields: [], intensities: [1, 2, 3] });
    const messages = [...recording.slice(0, 100), invalid];
    const scene = createScene(Layer, messages);
    scene.seek(9n * SEC);
    scene.play(11n * SEC);
    set(scene, "flatColor", "#123456");
    scene.frame();
    const words = new Set(scene.colors().map((text) => text.split(" ")[1]));
    expect(words.size).toBe(1);
    expect(words).not.toContain("ffffffff");
  });

  it("doesn't add scans it left out when it reads for a color", () => {
    const keep = vi.spyOn(KeptSources.prototype, "keep").mockImplementation(noop);
    const scene = createScene(Layer, recording, map);
    scene.seek(10n * SEC);
    const ring = scene.layer.renderables.get(TOPIC)!.decayRing()!;
    ring.enforceLimits({ maxPoints: 40, reservePoints: 0 });
    const { older } = scene.shown();
    expect(older.length).toBeLessThan(21);
    set(scene, "colorMap", "rainbow");
    scene.refresh();
    expect(scene.shown().older).toEqual(older);
    expect(scene.layer.needsHistoryOf(TOPIC)).toBe(false);
    keep.mockRestore();
  });

  it("reads the scans that playback left out before there was a decay time", () => {
    const scene = createScene(Layer, recording, { decayTime: 0 });
    scene.seek(9n * SEC);
    scene.play(10n * SEC);
    set(scene, "decayTime", 3);
    scene.play(11n * SEC);
    scene.play(12n * SEC);
    scene.seek(12n * SEC);
    expectSameAsNew(scene);
  });

  it("keeps nothing of scans that extensions converted or that have no ID", () => {
    for (const change of [{ isConvertedByExtension: true as const }, { recordId: undefined }]) {
      const scene = createScene(
        Layer,
        recording.map((event) => ({ ...event, ...change })),
      );
      scene.seek(10n * SEC);
      scene.reads();
      scene.seek(9n * SEC);
      expect(scene.reads()).toBeGreaterThan(29);
    }
  });

  it("frees the kept scans when nothing takes them", () => {
    const scene = createScene(Layer, recording);
    scene.seek(10n * SEC);
    const ring = scene.layer.renderables.get(TOPIC)!.decayRing()!;
    const dispose = vi.spyOn(ring, "dispose");
    scene.layer.keepHistory();
    scene.layer.removeAllRenderables();
    expect(dispose).not.toHaveBeenCalled();
    scene.frame();
    expect(dispose).toHaveBeenCalledOnce();
  });
});

describe("filtered point clouds through seeks", () => {
  const recording = Array.from({ length: 300 }, (_, i) => cloud(i));
  const rasterOf = ({ layer }: ReturnType<typeof createScene>) =>
    layer.renderables.get(TOPIC)!.decayRing()!.points();

  it("tests kept and new scans on the GPU", () => {
    const scene = createScene(PointClouds, recording, { pointFilter: "{x>95}" });
    scene.seek(10n * SEC);
    const before = rasterOf(scene);
    before.clearFilterQueue(); // as drawing does
    scene.play(105n * (SEC / 10n));
    before.clearFilterQueue();
    scene.seek(9n * SEC);
    const after = rasterOf(scene);
    expect(after).toBe(before);
    const tested = after.queuedFilter();
    expect(tested.every(({ showsAll }) => !showsAll)).toBe(true);
    expect(tested.reduce((sum, { count }) => sum + count, 0)).toBeGreaterThanOrEqual(
      2 * scene.shown().count,
    );
  });

  // The sine is filtered on the CPU
  it.each(["{x>1000}", "{x.@sin>2}"])("forgets the filter %s removed during the seek", (filter) => {
    const scene = createScene(PointClouds, recording, { pointFilter: filter });
    scene.seek(10n * SEC);
    const { layer, renderer } = scene;
    layer.keepHistory();
    layer.removeAllRenderables();
    set(scene, "pointFilter", "");
    const { handler } = layer.getSubscriptions()[0]!.subscription;
    handler(recording[100] as never);
    layer.startFrame(renderer.currentTime, "map", "map");
    const ring = layer.renderables.get(TOPIC)!.decayRing()!;
    expect(ring.isFiltered()).toBe(false);
    expect(ring.points().maskAttribute()).toBeUndefined();
    const slots = new Uint16Array(ring.points().slotAttribute()!.array.buffer);
    expect(slots.filter((slot) => slot !== 65535)).toHaveLength(2 * ring.scanCount());
  });
});

describe("stixels after a color change", () => {
  const recording = Array.from({ length: 300 }, (_, i) => cloud(i));
  const settings = { colorMode: "colormap", colorMap: "turbo", stixelsEnabled: true };
  const stixelColors = (scene: ReturnType<typeof createScene>) => {
    scene.colors();
    return scene.layer.renderables
      .get(TOPIC)!
      .children.flatMap((child) => {
        const { geometry } = child as { geometry?: DynamicBufferGeometry };
        if (geometry?.name.endsWith("stixelGeometry") !== true) {
          return [];
        }
        const { position, color } = geometry.attributes;
        return `${position!.array.slice(0, 12).join()} ${color!.array.slice(0, 16).join()}`;
      })
      .sort();
  };

  it.each([
    ["in memory", { isKept: true, hasIds: true, isThinned: false }],
    ["read again", { isKept: false, hasIds: true, isThinned: false }],
    ["read again without IDs", { isKept: false, hasIds: false, isThinned: false }],
    ["in memory without IDs", { isKept: true, hasIds: false, isThinned: false }],
    ["that the points left out", { isKept: true, hasIds: true, isThinned: true }],
  ])("have the new colors, with messages %s", (_name, { isKept, hasIds, isThinned }) => {
    const keep = isKept
      ? undefined
      : vi.spyOn(KeptSources.prototype, "keep").mockImplementation(noop);
    const messages = hasIds
      ? recording
      : recording.map((event) => ({ ...event, recordId: undefined }));
    const scene = createScene(PointClouds, messages, settings);
    scene.seek(10n * SEC);
    const old = stixelColors(scene);
    if (isThinned) {
      const ring = scene.layer.renderables.get(TOPIC)!.decayRing()!;
      ring.enforceLimits({ maxPoints: 40, reservePoints: 0 });
    }
    set(scene, "colorMap", "rainbow");
    scene.colors();
    if (scene.layer.needsHistoryOf(TOPIC)) {
      scene.refresh();
    }
    expect(scene.layer.needsHistoryOf(TOPIC)).toBe(false);
    const fresh = createScene(PointClouds, messages, { ...settings, colorMap: "rainbow" });
    fresh.seek(10n * SEC);
    expect(stixelColors(scene)).toEqual(stixelColors(fresh));
    expect(stixelColors(scene)).not.toEqual(old);
    expect(old.length).toBeGreaterThan(29);
    keep?.mockRestore();
  });
});

describe("computed fields through seeks", () => {
  const recording = Array.from({ length: 300 }, (_, i) => cloud(i));
  const settings = { colorMode: "colormap", colorField: "far", computedFields: "far = x.@mul(2)" };

  it("colors older scans again when the color is computed in another way", () => {
    const scene = createScene(PointClouds, recording, settings);
    scene.seek(10n * SEC);
    scene.reads();
    scene.seek(9n * SEC);
    expect(scene.reads()).toBeLessThan(13);
    const computedFields = "far = x.@mod(3)";
    set(scene, "computedFields", computedFields);
    set(scene, "minValue", 0);
    set(scene, "maxValue", 5);
    scene.frame();
    expect(scene.reads()).toBe(0);
    const fresh = createScene(PointClouds, recording, {
      ...settings,
      computedFields,
      minValue: 0,
      maxValue: 5,
    });
    fresh.seek(9n * SEC);
    expect(scene.colors()).toEqual(fresh.colors());
  });

  it.each([
    ["z", ""],
    ["_auto_distance", ""],
    ["far", "far = x.@mul(2)"],
  ])("colors by %s without the messages, from the positions", (colorField, computedFields) => {
    const keep = vi.spyOn(KeptSources.prototype, "keep").mockImplementation(noop);
    const before = { ...settings, computedFields, colorMode: "flat", colorField };
    const scene = createScene(PointClouds, recording, before);
    scene.seek(10n * SEC);
    set(scene, "colorMode", "colormap");
    scene.frame();
    expect(scene.layer.needsHistoryOf(TOPIC)).toBe(false);
    const fresh = createScene(PointClouds, recording, { ...before, colorMode: "colormap" });
    fresh.seek(10n * SEC);
    expect(scene.colors()).toEqual(fresh.colors());
    keep.mockRestore();
  });

  it("shows the fields of now for scans from before a seek", () => {
    const scene = createScene(PointClouds, recording, { ...settings, colorField: "x" });
    scene.seek(10n * SEC);
    scene.seek(9n * SEC);
    set(scene, "computedFields", "far = x.@mul(3)");
    const ring = scene.layer.renderables.get(TOPIC)!.decayRing()!;
    const { renderable, instanceIndex } = ring.pickedPart(
      ring.points(),
      0,
      Infinity,
    ) as unknown as {
      renderable: { instanceDetails: (i: number) => { x: number; far: number } };
      instanceIndex: number;
    };
    const { x, far } = renderable.instanceDetails(instanceIndex);
    expect(x).toBeGreaterThan(0);
    expect(far).toBe(3 * x);
  });
});
