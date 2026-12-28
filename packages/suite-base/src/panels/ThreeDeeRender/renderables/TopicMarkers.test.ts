/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";
import type { Mock } from "vitest";
import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { DEFAULT_CAMERA_STATE } from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import { DEFAULT_PUBLISH_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/PublishSettings";

import { FrameAxes } from "./FrameAxes";
import { TopicMarkers } from "./TopicMarkers";
import { RendererConfig } from "../IRenderer";
import { lookupOf, recordPlacement, tracePlacement } from "../placement";
import { Marker, MarkerAction, MarkerType } from "../ros";
import { makePose, Transform } from "../transforms";
import { updatePose } from "../updatePose";

vi.mock("three/examples/jsm/libs/draco/draco_decoder.wasm", () => ({ default: "" }));
vi.mock(
  "three/webgpu",
  async () => await (await import("../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);

const config: RendererConfig = {
  cameraState: DEFAULT_CAMERA_STATE,
  followMode: "follow-pose",
  followTf: undefined,
  fixedFrame: undefined,
  scene: {},
  transforms: {},
  topics: {},
  layers: {},
  publish: DEFAULT_PUBLISH_SETTINGS,
  imageMode: {},
};

function quat(axis: [number, number, number], angle: number) {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis).normalize(), angle);
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

function cube(id: number, frameId: string, stampSec: number): Marker {
  return {
    header: { frame_id: frameId, stamp: { sec: stampSec, nsec: 0 } },
    ns: "ns",
    id,
    type: MarkerType.CUBE,
    action: MarkerAction.ADD,
    pose: { position: { x: id, y: 2, z: -1 }, orientation: quat([1, 2, 3], 0.3 * id) },
    scale: { x: 1, y: 1, z: 1 },
    color: { r: 1, g: 0, b: 0, a: 1 },
    lifetime: { sec: 0, nsec: 0 },
    frame_locked: false,
    points: [],
    colors: [],
    text: "",
    mesh_resource: "",
    mesh_use_embedded_materials: false,
  };
}

describe("TopicMarkers.startFrame", () => {
  let renderer: Renderer;

  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
    setupVitestCanvasMock();
    const parent = document.createElement("div");
    const canvas = document.createElement("canvas");
    parent.appendChild(canvas);
    renderer = new Renderer({
      canvas,
      config,
      interfaceMode: "3d",
      fetchAsset: async () => {
        throw new Error("unused");
      },
      testOptions: {},
      customCameraModels: new Map(),
    });
    // map <- base (moving) <- arm, all rotated
    const tree = renderer.transformTree;
    for (const [sec, x] of [
      [1, 0],
      [3, 4],
    ] as const) {
      tree.addTransform(
        "base",
        "map",
        BigInt(sec) * 1_000_000_000n,
        new Transform([x, 1, 0], [0, 0, Math.sin(0.4 * sec), Math.cos(0.4 * sec)]),
      );
    }
    const q = quat([0, 1, 1], 0.7);
    tree.addTransform("arm", "base", 0n, new Transform([0.5, -2, 1], [q.x, q.y, q.z, q.w]));
  });

  afterEach(() => {
    renderer.dispose();
    // jsdom has no WebGPU; the renderer warns about it
    (console.warn as Mock).mockClear();
  });

  function makeTopic(): TopicMarkers {
    return new TopicMarkers("/markers", renderer, {
      receiveTime: 0n,
      messageTime: 0n,
      frameId: "",
      pose: makePose(),
      settingsPath: ["topics", "/markers"],
      settings: {
        visible: true,
        color: undefined,
        showOutlines: undefined,
        selectedIdVariable: undefined,
        namespaces: {},
      },
      topic: "/markers",
    });
  }

  it("poses each marker as the per-marker transform did", () => {
    const topic = makeTopic();
    const markers = [cube(1, "arm", 2), cube(2, "arm", 2), cube(3, "base", 2), cube(4, "map", 1)];
    for (const marker of markers) {
      topic.addMarkerMessage(marker, 2_000_000_000n);
    }
    topic.startFrame(2_500_000_000n, "base", "map");

    for (const marker of markers) {
      const renderable = topic.namespaces.get("ns")!.markersById.get(marker.id)!;
      const expected = new THREE.Object3D();
      expected.userData.pose = marker.pose;
      expect(
        updatePose(
          expected,
          renderer.transformTree,
          "base",
          "map",
          marker.header.frame_id,
          2_500_000_000n,
          BigInt(marker.header.stamp.sec) * 1_000_000_000n,
        ),
      ).toBe(true);
      expect(renderable.visible).toBe(true);
      for (const axis of ["x", "y", "z"] as const) {
        expect(renderable.position[axis]).toBeCloseTo(expected.position[axis], 9);
      }
      expect(Math.abs(renderable.quaternion.dot(expected.quaternion))).toBeCloseTo(1, 9);
    }
  });

  it("normalizes the composed orientation of a marker with a non-unit quaternion", () => {
    const topic = makeTopic();
    const marker = cube(1, "arm", 2);
    marker.pose.orientation = { x: 0, y: 0, z: 0.6, w: 1.6 };
    topic.addMarkerMessage(marker, 2_000_000_000n);
    topic.startFrame(2_000_000_000n, "map", "map");
    const renderable = topic.namespaces.get("ns")!.markersById.get(1)!;
    expect(renderable.quaternion.length()).toBeCloseTo(1, 12);
  });

  it("hides markers whose frame has no transform and reports it", () => {
    const topic = makeTopic();
    topic.addMarkerMessage(cube(1, "unknown", 2), 2_000_000_000n);
    topic.addMarkerMessage(cube(2, "arm", 2), 2_000_000_000n);
    topic.startFrame(2_000_000_000n, "map", "map");

    const byId = topic.namespaces.get("ns")!.markersById;
    expect(byId.get(1)!.visible).toBe(false);
    expect(byId.get(2)!.visible).toBe(true);
    expect(renderer.settings.errors.errors.errorAtPath(["topics", "/markers"])).toMatch(/unknown/);
  });

  it("records how an inspected marker was placed, also when nothing else changed", () => {
    const topic = makeTopic();
    new THREE.Scene().add(topic);
    topic.addMarkerMessage(cube(1, "arm", 2), 2_000_000_000n);
    topic.startFrame(2_500_000_000n, "base", "map");
    const renderable = topic.namespaces.get("ns")!.markersById.get(1)!;

    renderer.inspectPlacement(renderable);
    const posed = renderable.position.clone();
    renderable.position.set(0, 0, 0);
    topic.startFrame(2_500_000_000n, "base", "map");
    // Without posing all markers of the topic again
    expect(renderable.position.toArray()).toEqual([0, 0, 0]);
    renderable.position.copy(posed);
    const lookup = lookupOf(renderable)!;
    const { drawn, legs } = tracePlacement(renderer.transformTree, lookup, () => false);
    expect(lookup.srcTime).toBe(2_000_000_000n);
    expect(legs.map(({ from, to }) => [from, to])).toEqual([
      ["arm", "map"],
      ["map", "base"],
    ]);
    expect(renderable.position.distanceTo(new THREE.Vector3(...drawn!.position))).toBeLessThan(
      1e-9,
    );

    renderer.inspectPlacement();
    expect(renderable.userData).not.toHaveProperty("placement");
  });

  it("gives markers that are deleted and re-added the same objects", () => {
    const topic = makeTopic();
    const publish = (ids: number[]) => {
      topic.addMarkerMessage({ ...cube(0, "arm", 2), action: MarkerAction.DELETEALL }, 0n);
      for (const id of ids) {
        topic.addMarkerMessage(cube(id, "arm", 2), 0n);
      }
      return new Map(topic.namespaces.get("ns")!.markersById);
    };
    const first = publish([1, 2, 3, 4, 5]);
    // Fewer markers leave spare objects in the pool
    for (const ids of [[1, 2, 3], [3, 1], [2, 1], [1], [5, 4, 3, 2, 1]]) {
      const markers = publish(ids);
      expect(ids.map((id) => markers.get(id) === first.get(id))).toEqual(ids.map(() => true));
    }
    // New markers use the spares, each only once
    const others = publish([6, 7, 8, 9, 10]);
    const spares = new Set(first.values());
    expect([...others.values()].map((marker) => spares.delete(marker))).toEqual(
      Array(5).fill(true),
    );
    expect(others.get(6)!.name).toContain("6");
  });

  it("keeps recording a pooled marker that a seek moved to a new topic object", () => {
    const place = (topic: TopicMarkers) => {
      new THREE.Scene().add(topic);
      topic.addMarkerMessage(cube(1, "arm", 2), 2_000_000_000n);
      return topic.namespaces.get("ns")!.markersById.get(1)!;
    };
    const before = makeTopic();
    const renderable = place(before);
    const recording = recordPlacement(renderable);
    before.dispose();
    renderable.removeFromParent();
    const after = makeTopic();
    expect(place(after)).toBe(renderable);

    // The second frame has the same inputs
    for (let frame = 0; frame < 2; frame++) {
      recording.clear();
      after.startFrame(2_500_000_000n, "base", "map");
      expect(lookupOf(renderable)).toBeDefined();
    }
    recording.stop();
    expect(after.userData).not.toHaveProperty("placement");
  });

  it("skips repainting with unchanged inputs and redoes it after a change", () => {
    const topic = makeTopic();
    topic.addMarkerMessage(cube(1, "arm", 2), 2_000_000_000n);
    topic.startFrame(2_000_000_000n, "map", "map");
    const renderable = topic.namespaces.get("ns")!.markersById.get(1)!;
    const posed = renderable.position.clone();

    // A camera move repaints with the same time, frames and transforms (and a new config)
    renderable.position.set(0, 0, 0);
    renderer.config = { ...renderer.config, cameraState: { ...DEFAULT_CAMERA_STATE, distance: 3 } };
    topic.startFrame(2_000_000_000n, "map", "map");
    expect(renderable.position.toArray()).toEqual([0, 0, 0]);

    // A new time poses again
    topic.startFrame(2_100_000_000n, "map", "map");
    expect(renderable.position.distanceTo(posed)).toBeLessThan(1e-9);

    // So does a new message at the same time
    renderable.position.set(0, 0, 0);
    topic.addMarkerMessage(cube(1, "arm", 2), 2_000_000_000n);
    topic.startFrame(2_100_000_000n, "map", "map");
    expect(renderable.position.distanceTo(posed)).toBeLessThan(1e-9);

    // And a topic settings change
    renderable.position.set(0, 0, 0);
    renderer.config = { ...renderer.config, topics: { "/markers": { visible: true } } };
    topic.startFrame(2_100_000_000n, "map", "map");
    expect(renderable.position.distanceTo(posed)).toBeLessThan(1e-9);

    // And a transform change
    renderable.position.set(0, 0, 0);
    renderer.transformTree.addTransform("arm", "base", 1n, Transform.Identity());
    topic.startFrame(2_100_000_000n, "map", "map");
    expect(renderable.position.length()).toBeGreaterThan(0);
  });

  it("re-poses a paused panel after a frame offset edit", () => {
    const topic = makeTopic();
    topic.addMarkerMessage(cube(1, "arm", 2), 2_000_000_000n);
    topic.startFrame(2_000_000_000n, "map", "map");
    const renderable = topic.namespaces.get("ns")!.markersById.get(1)!;
    const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
    renderer.emit("transformTreeUpdated", renderer);
    const moved = (edit: () => void) => {
      const before = renderable.position.clone();
      edit();
      topic.startFrame(2_000_000_000n, "map", "map");
      return renderable.position.distanceTo(before);
    };

    // A legacy per-panel offset from the config, applied once offsets become editable
    renderer.updateConfig((draft) => {
      draft.transforms["frame:arm"] = { xyzOffset: [0, 2, 0] };
    });
    expect(
      moved(() => {
        frameAxes.handleSettingsAction({
          action: "update",
          payload: { path: ["transforms", "settings", "editable"], input: "boolean", value: true },
        });
      }),
    ).toBeGreaterThan(0);

    // A layout-wide offset typed in the settings
    expect(
      moved(() => {
        frameAxes.handleSettingsAction({
          action: "update",
          payload: {
            path: ["transforms", "frame:arm", "xyzOffset"],
            input: "vec3",
            value: [1, 0, 0],
          },
        });
      }),
    ).toBeGreaterThan(0);
  });

  it("tells markers made of several parts from single ones", () => {
    const topic = makeTopic();
    const points = [
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
    ];
    topic.addMarkerMessage(cube(1, "map", 0), 0n);
    topic.addMarkerMessage({ ...cube(2, "map", 0), type: MarkerType.CUBE_LIST, points }, 0n);
    topic.addMarkerMessage({ ...cube(3, "map", 0), type: MarkerType.ARROW, points }, 0n);
    const parts = [...topic.namespaces.get("ns")!.markersById.values()].map((m) => m.partPose());
    expect(parts).toEqual([undefined, "origin", "origin"]);
  });

  it("frees its batches only once the next frame is drawn, so a seek reuses their shaders", async () => {
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await renderer.ready;
    const topic = makeTopic();
    topic.addMarkerMessage(cube(1, "map", 0), 0n);
    topic.startFrame(0n, "map", "map");
    const calls: string[] = [];
    topic.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) {
        object.addEventListener("dispose", () => calls.push("dispose"));
      }
    });
    vi.spyOn(renderer.gl, "render").mockImplementation(() => {
      calls.push("draw");
    });

    topic.dispose();
    expect(calls).toEqual([]);
    renderer.animationFrame();
    expect(calls).toEqual(["draw", "dispose"]);
    visible.mockRestore();
  });
});
