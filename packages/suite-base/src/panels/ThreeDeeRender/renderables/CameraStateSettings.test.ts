/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as THREE from "three";
import type { Mock } from "vitest";
import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { Asset } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import {
  DEFAULT_CAMERA_STATE,
  DEFAULT_ORBIT_CONTROLS_CONFIG,
} from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import { DEFAULT_PUBLISH_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/PublishSettings";

import { RendererConfig } from "../IRenderer";
import { makePose } from "../transforms";
import { CameraStateSettings } from "./CameraStateSettings";

let mockOrbitControls!: {
  screenSpacePanning: boolean;
  mouseButtons: { LEFT: number; MIDDLE: number; RIGHT: number };
  touches: { ONE: number; TWO: number };
  keys: { LEFT: string; RIGHT: string; UP: string; BOTTOM: string };
  addEventListener: Mock;
  listenToKeyEvents: Mock;
  getDistance: Mock;
  getPolarAngle: Mock;
  getAzimuthalAngle: Mock;
  target: THREE.Vector3;
  update: Mock;
  enabled: boolean;
  pan: Mock;
  rotateLeft: Mock;
  rotateUp: Mock;
  dispose: Mock;
  minPolarAngle: number;
  maxPolarAngle: number;
  maxDistance: number;
};

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(function (query) {
      return {
        matches: false,
        media: query,
        onchange: undefined,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }),
  });
});

vi.mock("three/examples/jsm/libs/draco/draco_decoder.wasm", () => ({ default: "" }));

vi.mock("three/examples/jsm/controls/OrbitControls", () => ({
  OrbitControls: vi.fn().mockImplementation(function () {
    return mockOrbitControls;
  }),
}));

vi.mock(
  "three/webgpu",
  async () => await (await import("../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);

function setupOrbitControlsMock() {
  mockOrbitControls = {
    ...DEFAULT_ORBIT_CONTROLS_CONFIG,
    addEventListener: vi.fn(),
    listenToKeyEvents: vi.fn(),
    getDistance: vi.fn().mockReturnValue(DEFAULT_CAMERA_STATE.distance),
    getPolarAngle: vi.fn().mockReturnValue(THREE.MathUtils.degToRad(DEFAULT_CAMERA_STATE.phi)),
    getAzimuthalAngle: vi
      .fn()
      .mockReturnValue(THREE.MathUtils.degToRad(-DEFAULT_CAMERA_STATE.thetaOffset)),
    target: new THREE.Vector3(...DEFAULT_CAMERA_STATE.targetOffset),
    update: vi.fn(),
    enabled: true,
    pan: vi.fn(),
    rotateLeft: vi.fn(),
    rotateUp: vi.fn(),
    dispose: vi.fn(),
    minPolarAngle: 0,
    maxPolarAngle: Math.PI,
    maxDistance: Infinity,
  };
}

const defaultRendererConfig: RendererConfig = {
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

const fetchAsset = async (uri: string, options?: { signal?: AbortSignal }): Promise<Asset> => {
  const response = await fetch(uri, options);
  return {
    uri,
    data: new Uint8Array(await response.arrayBuffer()),
    mediaType: response.headers.get("content-type") ?? undefined,
  };
};

const defaultRendererProps = {
  config: defaultRendererConfig,
  interfaceMode: "3d" as const,
  fetchAsset,
  customCameraModels: new Map(),
};

describe("CameraStateSettings", () => {
  let canvas: HTMLCanvasElement;
  let parent: HTMLDivElement;
  let renderer: Renderer;

  beforeEach(() => {
    vi.clearAllMocks();
    setupVitestCanvasMock();
    setupOrbitControlsMock();
    parent = document.createElement("div");
    canvas = document.createElement("canvas");
    parent.appendChild(canvas);
    renderer = new Renderer({ ...defaultRendererProps, canvas });
  });

  afterEach(() => {
    renderer.dispose();
    (console.warn as Mock).mockClear(); // Suppress warnings from the Renderer during tests, if any
  });

  describe("constructor", () => {
    it("creates an instance with correct default settings", () => {
      // Given
      const aspect = 16 / 9;

      // When
      const cameraStateSettings = new CameraStateSettings(renderer, canvas, aspect);
      cameraStateSettings.setCameraState(DEFAULT_CAMERA_STATE);

      // Then
      expect(cameraStateSettings).toBeInstanceOf(CameraStateSettings);
      expect(cameraStateSettings.getActiveCamera().type).toBe("PerspectiveCamera");
      expect(cameraStateSettings.getCameraState()).toMatchObject({
        ...DEFAULT_CAMERA_STATE,
        distance: expect.closeTo(DEFAULT_CAMERA_STATE.distance), // floating point comparisons
        phi: expect.closeTo(DEFAULT_CAMERA_STATE.phi),
        thetaOffset: expect.closeTo(DEFAULT_CAMERA_STATE.thetaOffset),
      });
      expect(cameraStateSettings.settingsNodes()).toHaveLength(2);
    });
  });

  it("moves the camera with WASD but not with Ctrl or Cmd held", () => {
    // Given
    const handler = new CameraStateSettings(renderer, canvas, 1);
    const press = (init: KeyboardEventInit) => {
      canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW", ...init }));
      return Object.values(mockOrbitControls.keys);
    };
    // When / Then
    expect(press({ metaKey: true })).not.toContain("KeyW");
    expect(press({ shiftKey: true })).toContain("KeyW");
    expect(press({ ctrlKey: true })).not.toContain("KeyW");
    expect(press({})).toContain("KeyW");
    handler.dispose();
  });

  it("bounds map zoom-out while keeping ordinary and orthographic cameras unbounded", () => {
    // Given
    Object.defineProperty(renderer, "sharedMap", {
      value: { maxCameraDistance: 1000 },
      configurable: true,
    });
    const handler = new CameraStateSettings(renderer, canvas, 1);
    // When / Then: map-backed perspective distance is bounded.
    handler.setCameraState({ ...DEFAULT_CAMERA_STATE, distance: 1e12 });
    expect(mockOrbitControls.maxDistance).toBe(1000);
    expect(handler.getActiveCamera().position.length()).toBeCloseTo(1000);
    // When / Then: orthographic distance remains unbounded.
    handler.setCameraState({ ...DEFAULT_CAMERA_STATE, perspective: false, distance: 1e12 });
    expect(mockOrbitControls.maxDistance).toBe(Infinity);
    // When / Then: ordinary 3D distance remains unbounded.
    Object.defineProperty(renderer, "sharedMap", { value: undefined });
    handler.setCameraState({ ...DEFAULT_CAMERA_STATE, distance: 1e12 });
    expect(mockOrbitControls.maxDistance).toBe(Infinity);
    expect(handler.getActiveCamera().position.length()).toBeCloseTo(1e12, 0);
    handler.dispose();
  });

  it("pushes the orbit target forward instead of stalling when zooming in past the near plane", () => {
    const handler = new CameraStateSettings(renderer, canvas, 1);
    const camera = handler.getActiveCamera();
    handler.setCameraState({ ...DEFAULT_CAMERA_STATE, distance: 2, near: 0.5 });
    mockOrbitControls.getDistance.mockImplementation(() =>
      mockOrbitControls.target.distanceTo(camera.position),
    );
    const listener = (type: string) =>
      mockOrbitControls.addEventListener.mock.calls.find(([t]) => t === type)![1] as () => void;
    const before = mockOrbitControls.target.clone();

    // When: a wheel zoom moves the camera to 0.2 from the target (below 2 * near)
    listener("start")();
    camera.position.lerp(mockOrbitControls.target, 0.9);
    listener("change")();

    // Then: the target moved away so the distance stays at the floor
    expect(mockOrbitControls.getDistance()).toBeCloseTo(1);
    expect(mockOrbitControls.target.distanceTo(before)).toBeCloseTo(0.8);
    handler.dispose();
  });

  it("draws camera moves at once but writes them to the config only when the camera rests", () => {
    vi.useFakeTimers();
    try {
      const handler = new CameraStateSettings(renderer, canvas, 1);
      const onConfigChange = vi.fn();
      renderer.on("configChange", onConfigChange);
      const queueFrame = vi.spyOn(renderer, "queueAnimationFrame");
      const change = mockOrbitControls.addEventListener.mock.calls.findLast(
        ([type]) => type === "change",
      )![1] as () => void;

      // When: the user drags the camera over several pointer moves
      for (const distance of [30, 31, 32]) {
        mockOrbitControls.getDistance.mockReturnValue(distance);
        change();
        vi.advanceTimersByTime(16);
      }

      // Then: every move draws a frame, but nothing reaches React yet
      expect(queueFrame).toHaveBeenCalled();
      expect(onConfigChange).not.toHaveBeenCalled();

      // When: the camera rests
      vi.advanceTimersByTime(150);

      // Then: the final camera state is written once
      expect(onConfigChange).toHaveBeenCalledTimes(1);
      expect(renderer.config.cameraState.distance).toBe(32);
      handler.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes a pending camera move before applying a settings edit", () => {
    vi.useFakeTimers();
    try {
      const handler = renderer.cameraHandler as CameraStateSettings;
      // When: the camera moves and the 2D/3D toggle follows before the camera rests
      mockOrbitControls.getDistance.mockReturnValue(30);
      renderer.emit("cameraMove", renderer);
      handler.handleSettingsAction({
        action: "update",
        payload: { path: ["cameraState", "perspective"], input: "boolean", value: false },
      });

      // Then: the edit applies on top of the moved camera instead of the old one, at once
      expect(renderer.config.cameraState).toMatchObject({ distance: 30, perspective: false });
      const camera = handler.getActiveCamera() as THREE.OrthographicCamera;
      expect(camera.type).toBe("OrthographicCamera");
      expect(camera.top).toBe(15); // half the distance
      vi.advanceTimersByTime(500);
      expect(renderer.config.cameraState).toMatchObject({ distance: 30, perspective: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a camera move that is followed by a resize before the camera rests", () => {
    vi.useFakeTimers();
    try {
      const handler = renderer.cameraHandler as CameraStateSettings;
      mockOrbitControls.getDistance.mockReturnValue(30);
      renderer.emit("cameraMove", renderer);

      handler.handleResize(200, 100, 1);

      expect(renderer.config.cameraState.distance).toBe(30);
      expect(handler.getActiveCamera().position.length()).toBeCloseTo(30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves a camera move that is still pending when the renderer is disposed", () => {
    vi.useFakeTimers();
    try {
      const onConfigChange = vi.fn();
      renderer.on("configChange", onConfigChange);
      mockOrbitControls.getDistance.mockReturnValue(30);
      renderer.emit("cameraMove", renderer);

      renderer.dispose();

      // The panel hears about the move before the renderer drops its listeners
      expect(onConfigChange).toHaveBeenCalledTimes(1);
      expect(renderer.config.cameraState.distance).toBe(30);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("trackpad scrolling", () => {
    const scroll = (init: WheelEventInit) => {
      Object.defineProperty(canvas, "clientHeight", { value: 200, configurable: true });
      const event = new WheelEvent("wheel", { deltaX: 10, deltaY: 20, ...init });
      Object.defineProperty(event, "wheelDeltaX", { value: -30 });
      Object.defineProperty(event, "wheelDeltaY", { value: -60 });
      canvas.dispatchEvent(event);
    };

    it("pans without a modifier", () => {
      scroll({});
      expect(mockOrbitControls.target.toArray()).not.toEqual(DEFAULT_CAMERA_STATE.targetOffset);
      expect(mockOrbitControls.rotateLeft).not.toHaveBeenCalled();
    });

    it.each([{ shiftKey: true }, { altKey: true }])("orbits with %o", (modifier) => {
      scroll(modifier);
      expect(mockOrbitControls.target.toArray()).toEqual(DEFAULT_CAMERA_STATE.targetOffset);
      expect(mockOrbitControls.rotateLeft.mock.calls[0]![0]).toBeCloseTo(-0.1 * Math.PI);
      expect(mockOrbitControls.rotateUp.mock.calls[0]![0]).toBeCloseTo(-0.2 * Math.PI);
    });
  });

  describe("two-finger twist", () => {
    const twist = (rotation: number) => {
      renderer.input.emit("pinch", new THREE.Vector2(), 1, new THREE.Vector2(), rotation);
    };

    it("turns the scene with the fingers, from above and from below", () => {
      twist(0.5);
      expect(mockOrbitControls.rotateLeft).toHaveBeenLastCalledWith(-0.5);
      mockOrbitControls.getPolarAngle.mockReturnValue(THREE.MathUtils.degToRad(120));
      twist(0.5);
      expect(mockOrbitControls.rotateLeft).toHaveBeenLastCalledWith(0.5);
    });

    it("leaves the camera alone for a plain pinch and while the controls are off", () => {
      twist(0);
      mockOrbitControls.enabled = false;
      twist(0.5);
      expect(mockOrbitControls.rotateLeft).not.toHaveBeenCalled();
    });
  });

  describe("screen space panning", () => {
    const aspect = 16 / 9;

    it("defaults to screen space panning disabled", () => {
      // Given: A newly constructed CameraStateSettings instance
      new CameraStateSettings(renderer, canvas, aspect);

      // Then: Screen space panning should be disabled by default
      expect(mockOrbitControls.screenSpacePanning).toBe(false);
    });

    it("enables screen space panning when Alt key is held", () => {
      // Given: A CameraStateSettings instance with canvas keyboard listeners attached
      new CameraStateSettings(renderer, canvas, aspect);

      // When: A keydown event fires with the Alt key held
      canvas.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, bubbles: true }));

      // Then: Screen space panning should be enabled
      expect(mockOrbitControls.screenSpacePanning).toBe(true);
    });

    it("disables screen space panning when Alt key is released", () => {
      // Given: A CameraStateSettings instance with Alt key already held
      new CameraStateSettings(renderer, canvas, aspect);
      canvas.dispatchEvent(new KeyboardEvent("keydown", { altKey: true, bubbles: true }));

      // When: A keyup event fires without the Alt key
      canvas.dispatchEvent(new KeyboardEvent("keyup", { altKey: false, bubbles: true }));

      // Then: Screen space panning should be disabled again
      expect(mockOrbitControls.screenSpacePanning).toBe(false);
    });

    it("does not enable screen space panning on keydown without Alt", () => {
      // Given: A CameraStateSettings instance with canvas keyboard listeners attached
      new CameraStateSettings(renderer, canvas, aspect);

      // When: A keydown event fires without the Alt key
      canvas.dispatchEvent(new KeyboardEvent("keydown", { altKey: false, bubbles: true }));

      // Then: Screen space panning should remain disabled
      expect(mockOrbitControls.screenSpacePanning).toBe(false);
    });
  });

  it.each(["distance", "fovy", "near", "far", "phi", "thetaOffset"] as const)(
    "uses the default %s when the field is cleared instead of saving undefined",
    (key) => {
      // Given
      const handler = new CameraStateSettings(renderer, canvas, 1);
      // When
      handler.handleSettingsAction({
        action: "update",
        payload: { path: ["cameraState", key], input: "number", value: undefined },
      });
      // Then
      expect(renderer.config.cameraState[key]).toBe(DEFAULT_CAMERA_STATE[key]);
      handler.dispose();
    },
  );

  it("fills cleared target offset components with the default", () => {
    // Given
    const handler = new CameraStateSettings(renderer, canvas, 1);
    // When
    handler.handleSettingsAction({
      action: "update",
      payload: { path: ["cameraState", "targetOffset"], input: "vec3", value: [1, undefined, 3] },
    });
    // Then
    expect(renderer.config.cameraState.targetOffset).toEqual([
      1,
      DEFAULT_CAMERA_STATE.targetOffset[1],
      3,
    ]);
    handler.dispose();
  });

  it("stores the log depth switch in the scene config", () => {
    // Given
    const handler = new CameraStateSettings(renderer, canvas, 1);
    // When
    handler.handleSettingsAction({
      action: "update",
      payload: { path: ["cameraState", "logDepth"], input: "boolean", value: true },
    });
    // Then
    expect(renderer.config.scene.logDepth).toBe(true);
    handler.dispose();
  });

  it.each(["follow-pose", "follow-position", "follow-none"] as const)(
    "holds the view still in %s while a followed frame is moved",
    (mode) => {
      // Given a view that follows a frame below the one that moves
      const identity = { x: 0, y: 0, z: 0, w: 1 };
      const quarterTurn = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
      renderer.addTransform("map", "base_link", 0n, { x: 5, y: 0, z: 0 }, quarterTurn);
      renderer.addTransform("base_link", "lidar", 0n, { x: 1, y: 0, z: 2 }, identity);
      renderer.updateConfig((draft) => {
        draft.followMode = mode;
      });
      const handler = new CameraStateSettings(renderer, canvas, 1);
      handler.setCameraState(DEFAULT_CAMERA_STATE);
      /** The camera's pose in the map */
      const cameraInMap = (): number[] => {
        handler.startFrame(0n, "lidar", "map");
        const camera = handler.getActiveCamera();
        camera.updateWorldMatrix(true, false);
        const position = new THREE.Vector3();
        const orientation = new THREE.Quaternion();
        camera.matrixWorld.decompose(position, orientation, new THREE.Vector3());
        const pose = { position, orientation };
        const out = makePose();
        renderer.transformTree.apply(out, pose, "map", "map", "lidar", 0n, 0n);
        const { x, y, z, w } = out.orientation;
        const sign = Math.sign(w);
        return [
          out.position.x,
          out.position.y,
          out.position.z,
          x * sign,
          y * sign,
          z * sign,
          w * sign,
        ];
      };
      const expectSame = (actual: number[], expected: number[]) => {
        actual.forEach((value, i) => {
          expect(value).toBeCloseTo(expected[i]!, 5);
        });
      };
      const before = cameraInMap();
      handler.holdView();

      // When that frame moves and turns
      const base = renderer.transformTree.frame("base_link")!;
      base.offsetPosition = [0.5, -1, 0.25];
      base.offsetEulerDegrees = [30, 0, 20];

      // Then the camera stays where it was in the map
      expectSame(cameraInMap(), before);

      // Also when the tool opens again
      handler.holdView();
      expectSame(cameraInMap(), before);

      // And centering the view follows the frame to its new place
      handler.handleSettingsAction({
        action: "update",
        payload: { path: ["cameraState", "targetOffset"], input: "vec3", value: [0, 0, 0] },
      });
      const [x, y, z] = cameraInMap();
      const distance = Math.hypot(x! - before[0]!, y! - before[1]!, z! - before[2]!);
      expect(distance > 0.5).toBe(mode !== "follow-none");
      handler.dispose();
    },
  );
});
