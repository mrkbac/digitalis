/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as THREE from "three";
import type { Mock } from "vitest";
import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { SettingsTreeAction } from "@digitalis/suite";
import { Asset } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { DEFAULT_CAMERA_STATE } from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import { DARK_LABEL_BACKGROUND } from "@digitalis/suite-base/panels/ThreeDeeRender/color";
import { DEFAULT_PUBLISH_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/PublishSettings";
import { palette } from "@digitalis/theme";

import { RendererConfig } from "../IRenderer";
import { Transform, TransformTree } from "../transforms";
import {
  rpyDegreesToQuat,
  TRANSFORM_OFFSETS_VARIABLE,
  TransformOffsets,
  Vec3,
} from "../transforms/transformOffsets";
import { allUnattachedFrames, useUnattachedFramesStore } from "../transforms/unattachedFrames";
import { FrameAxes, setFrameOffsets } from "./FrameAxes";

vi.mock("three/examples/jsm/libs/draco/draco_decoder.wasm", () => ({ default: "" }));

vi.mock(
  "three/webgpu",
  async () => await (await import("../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: undefined,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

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

describe("FrameAxes", () => {
  let canvas: HTMLCanvasElement;
  let parent: HTMLDivElement;
  let renderer: Renderer;

  beforeEach(() => {
    vi.clearAllMocks();
    setupVitestCanvasMock();
    parent = document.createElement("div");
    canvas = document.createElement("canvas");
    parent.appendChild(canvas);
    renderer = new Renderer({ ...defaultRendererProps, canvas });
  });

  afterEach(() => {
    renderer.dispose();
    (console.warn as Mock).mockClear();
  });

  describe("details()", () => {
    it("returns frame details with parent and fixed frame", () => {
      // Given: A frame with a parent
      const parentFrame = renderer.transformTree.getOrCreateFrame("parent");
      const childFrame = renderer.transformTree.getOrCreateFrame("child");
      childFrame.setParent(parentFrame);

      // Trigger transform tree update to create renderables
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("child");

      // When: Getting details
      const details = renderable?.details();

      // Then: Should contain frame information
      expect(details).toBeDefined();
      expect(details?.child_frame_id).toBe("child");
      expect(details?.parent_frame_id).toBe("parent");
      expect(details?.fixed_frame_id).toBe("parent");
    });
  });

  describe("dispose()", () => {
    it("releases label back to pool when disposed", () => {
      // Given: A frame axis with a label
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");
      const label = renderable?.userData.label;

      const releaseSpy = vi.spyOn(renderer.labelPool, "release");

      // When: Disposing the renderable
      renderable?.dispose();

      // Then: Label should be released
      expect(releaseSpy).toHaveBeenCalledWith(label);
    });
  });

  describe("setColorScheme()", () => {
    it("sets labels to white foreground on dark background for dark theme", () => {
      // Given: FrameAxes extension with a frame
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");
      const label = renderable?.userData.label;

      const setColorSpy = vi.spyOn(label!, "setColor");
      const setBackgroundSpy = vi.spyOn(label!, "setBackgroundColor");

      // When: Setting dark color scheme
      frameAxes.setColorScheme("dark", undefined);

      // Then: Should set white text on the dark theme's data background
      expect(setColorSpy).toHaveBeenCalledWith(1, 1, 1);
      const { r, g, b } = DARK_LABEL_BACKGROUND;
      expect(setBackgroundSpy).toHaveBeenCalledWith(r, g, b, 0.99);
      // The label shader and the renderer each encode to sRGB
      const drawn = DARK_LABEL_BACKGROUND.clone().convertLinearToSRGB();
      expect(`#${drawn.getHexString()}`).toBe(palette.dark.background.default);
    });

    it("sets labels to black foreground on white background for light theme", () => {
      // Given: FrameAxes extension with a frame
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");
      const label = renderable?.userData.label;

      const setColorSpy = vi.spyOn(label!, "setColor");
      const setBackgroundSpy = vi.spyOn(label!, "setBackgroundColor");

      // When: Setting light color scheme
      frameAxes.setColorScheme("light", undefined);

      // Then: Should set black text (0, 0, 0) on white background (1, 1, 1)
      expect(setColorSpy).toHaveBeenCalledWith(0, 0, 0);
      expect(setBackgroundSpy).toHaveBeenCalledWith(1, 1, 1, 0.99);
    });

    it("adjusts foreground color based on custom background luminance", () => {
      // Given: FrameAxes extension with a frame
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");
      const label = renderable?.userData.label;

      const setColorSpy = vi.spyOn(label!, "setColor");
      const darkBackground = new THREE.Color(0.1, 0.1, 0.1); // Dark background

      // When: Setting color scheme with dark custom background
      frameAxes.setColorScheme("dark", darkBackground);

      // Then: Should use white foreground for dark background
      expect(setColorSpy).toHaveBeenCalledWith(1, 1, 1);
    });
  });

  describe("frame names without a set size", () => {
    const visibleNames = (
      labelSize?: number,
      frames: [name: string, x: number, y: number][] = [
        ["near_a", 0, 0],
        ["near_b", 0, 0.001],
        ["apart", 0, 5],
      ],
    ) => {
      renderer.updateConfig((draft) => {
        draft.scene.transforms = { labelSize };
      });
      renderer.input.canvasSize.set(800, 600);
      for (const [name, x, y] of frames) {
        renderer.addTransform("root", name, 0n, { x, y, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
      }
      renderer.emit("transformTreeUpdated", renderer);
      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      frameAxes.startFrame(0n, "root", "root");
      const names = frames.map(([name]) => name);
      return names.filter(
        (name) => frameAxes.renderables.get(name)?.userData.label.visible === true,
      );
    };

    it("hides a name that would cover another", () => {
      const names = visibleNames();
      expect(names).toContain("apart");
      expect(names.filter((name) => name.startsWith("near"))).toHaveLength(1);
    });

    it("keeps a name close to a frame whose arrows point down", () => {
      const camera = renderer.cameraHandler.getActiveCamera();
      camera.updateWorldMatrix(true, false);
      const turned = camera.getWorldQuaternion(new THREE.Quaternion());
      const up = new THREE.Vector3(1, 1, 1).normalize();
      const turn = (y: number) =>
        turned
          .clone()
          .multiply(new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, y, 0)));
      const origin = { x: 0, y: 0, z: 0 };
      renderer.addTransform("root", "arrows_up", 0n, origin, turn(1));
      renderer.addTransform("root", "arrows_down", 0n, origin, turn(-1));
      visibleNames(undefined, []);
      const { renderables } = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const distance = (name: string) => renderables.get(name)!.userData.label.position.length();
      // By how far the three arrows, 0.2 m long, reach up on screen
      const height = 0.2 / Math.sqrt(3);
      expect(distance("arrows_up") - distance("arrows_down")).toBeCloseTo(height);
    });

    it("ignores frames behind the camera", () => {
      // The camera looks at the root frame, onto which this position would be mirrored
      const camera = renderer.cameraHandler.getActiveCamera();
      camera.updateWorldMatrix(true, false);
      const behind = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
      const { x, y, z } = behind.multiplyScalar(2);
      renderer.addTransform("root", "behind", 0n, { x, y, z }, { x: 0, y: 0, z: 0, w: 1 });
      visibleNames(undefined, []);
      const { renderables } = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      expect(renderables.get("behind")?.userData.label.visible).toBe(false);
      expect(renderables.get("root")?.userData.label.visible).toBe(true);
    });

    it("shows every name once a size is set", () => {
      expect(visibleNames(0.2)).toEqual(["near_a", "near_b", "apart"]);
    });
  });

  describe("handleSettingsAction()", () => {
    it("returns early for reorder-node without updating frame offsets", () => {
      // Given: FrameAxes with a frame that has editable settings enabled
      renderer.updateConfig((draft) => {
        draft.scene.transforms = { editable: true };
        draft.transforms["frame:test_frame"] = { xyzOffset: [1, 2, 3] };
      });
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const frame = renderer.transformTree.frame("test_frame");

      // Verify initial state has offset
      expect(frame?.offsetPosition).toEqual([1, 2, 3]);

      // When: Sending reorder-node action that would change xyzOffset if processed
      const reorderAction: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["transforms", "frame:test_frame", "xyzOffset"],
          targetPath: ["transforms", "frame:test_frame"],
        },
      };
      frameAxes.handleSettingsAction(reorderAction);

      // Then: Frame offset remains unchanged (early return prevented processing)
      expect(frame?.offsetPosition).toEqual([1, 2, 3]);
      expect(renderer.config.transforms["frame:test_frame"]?.xyzOffset).toEqual([1, 2, 3]);
    });

    it("does not call saveSetting or update axis scale for reorder-node action", () => {
      // Given: FrameAxes with a specific axis scale
      renderer.updateConfig((draft) => {
        draft.scene.transforms = { axisSize: 2.5 };
      });
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");

      // Verify initial scale
      expect(renderable?.userData.axis.scale.x).toBe(2.5);

      // When: Sending reorder-node for settings path that would change axisSize
      const reorderAction: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["transformSettings", "axisSize"],
          targetPath: ["transformSettings"],
        },
      };
      frameAxes.handleSettingsAction(reorderAction);

      // Then: Axis scale remains unchanged (early return prevented saveSetting and setAxisScale)
      expect(renderable?.userData.axis.scale.x).toBe(2.5);
      expect(renderer.config.scene.transforms?.axisSize).toBe(2.5);
    });

    it("does not call updateConfig or toggle visibility for reorder-node action", () => {
      // Given: FrameAxes with mixed visibility states
      renderer.updateConfig((draft) => {
        draft.transforms["frame:frame1"] = { visible: true };
        draft.transforms["frame:frame2"] = { visible: false };
      });
      renderer.transformTree.getOrCreateFrame("frame1");
      renderer.transformTree.getOrCreateFrame("frame2");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable1 = frameAxes.renderables.get("frame1");
      const renderable2 = frameAxes.renderables.get("frame2");

      // Verify initial visibility states
      expect(renderable1?.userData.settings.visible).toBe(true);
      expect(renderable2?.userData.settings.visible).toBe(false);

      // When: Sending reorder-node that would normally flip a visibility value
      const reorderAction: SettingsTreeAction = {
        action: "reorder-node",
        payload: {
          path: ["transforms", "frame:frame2", "visible"],
          targetPath: ["transforms", "frame:frame2"],
        },
      };
      frameAxes.handleSettingsAction(reorderAction);

      // Then: Visibility states remain unchanged (early return prevented processing)
      expect(renderable1?.userData.settings.visible).toBe(true);
      expect(renderable2?.userData.settings.visible).toBe(false);
      expect(renderer.config.transforms["frame:frame2"]?.visible).toBe(false);
    });

    it("shows all frames when show-all action is triggered", () => {
      // Given: FrameAxes extension with multiple frames
      renderer.transformTree.getOrCreateFrame("frame1");
      renderer.transformTree.getOrCreateFrame("frame2");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;

      const action: SettingsTreeAction = {
        action: "perform-node-action",
        payload: {
          id: "show-all",
          path: ["transforms"],
        },
      };

      // When: Triggering show-all action
      frameAxes.handleSettingsAction(action);

      // Then: All renderables should be visible
      for (const renderable of frameAxes.renderables.values()) {
        expect(renderable.userData.settings.visible).toBe(true);
      }
    });

    it("hides all frames when hide-all action is triggered", () => {
      // Given: FrameAxes extension with multiple frames
      renderer.transformTree.getOrCreateFrame("frame1");
      renderer.transformTree.getOrCreateFrame("frame2");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;

      const action: SettingsTreeAction = {
        action: "perform-node-action",
        payload: {
          id: "hide-all",
          path: ["transforms"],
        },
      };

      // When: Triggering hide-all action
      frameAxes.handleSettingsAction(action);

      // Then: All renderables should be hidden
      for (const renderable of frameAxes.renderables.values()) {
        expect(renderable.userData.settings.visible).toBe(false);
      }
    });

    it("keeps the settings out of the frame list, and saves them where layouts hold them", () => {
      renderer.dispose();
      renderer = new Renderer({ ...defaultRendererProps, canvas });
      vi.spyOn(renderer, "transformTopicNames").mockReturnValue(["/poses"]);
      const [origin, upright] = [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 0, w: 1 },
      ];
      renderer.addTransform("root", "child", 0n, origin, upright);
      renderer.coordinateFrameList = renderer.transformTree.frameList();
      renderer.emit("transformTreeUpdated", renderer);
      const tree = renderer.settings.tree();
      const frames = tree.transforms?.children ?? {};
      expect(Object.keys(frames)).toEqual(["frame:root", "frame:child"]);
      expect(Object.keys(tree.transformSettings?.children ?? {})).toEqual(["staticTopics"]);

      const update = (path: string[], value: boolean | number) => {
        renderer.settings.handleAction({
          action: "update",
          payload:
            typeof value === "number"
              ? { path, input: "number", value }
              : { path, input: "boolean", value },
        });
      };
      update(["transformSettings", "axisSize"], 3);
      update(["transformSettings", "staticTopics", "/poses"], true);

      expect(renderer.config.scene.transforms).toMatchObject({
        axisSize: 3,
        staticTopics: { "/poses": true },
      });
      const settings = renderer.settings.tree().transformSettings;
      expect(settings?.fields?.axisSize?.value).toBe(3);
      expect(settings?.children?.staticTopics?.fields?.["/poses"]?.value).toBe(true);
    });

    it.each(["3d", "image"] as const)(
      "toggles all frame axes from the Frames row in %s mode",
      (interfaceMode) => {
        renderer.dispose();
        renderer = new Renderer({ ...defaultRendererProps, canvas, interfaceMode });
        const frameAxes = renderer.sceneExtensions.get(FrameAxes.extensionId) as FrameAxes;
        renderer.transformTree.getOrCreateFrame("settings");
        renderer.transformTree.getOrCreateFrame("other");
        renderer.coordinateFrameList = renderer.transformTree.frameList();
        renderer.emit("transformTreeUpdated", renderer);
        expect(renderer.settings.tree().transforms?.visible).toBe(interfaceMode === "3d");

        renderer.settings.handleAction({
          action: "update",
          payload: {
            input: "boolean",
            path: ["transforms", "frame:settings", "visible"],
            value: true,
          },
        });
        renderer.settings.handleAction({
          action: "update",
          payload: {
            input: "boolean",
            path: ["transforms", "frame:other", "visible"],
            value: false,
          },
        });
        expect(renderer.settings.tree().transforms?.visible).toBe(true);

        for (const visible of [false, true]) {
          renderer.settings.handleAction({
            action: "update",
            payload: { input: "boolean", path: ["transforms", "visible"], value: visible },
          });
          const node = renderer.settings.tree().transforms;
          expect(node?.visible).toBe(visible);
          for (const frameId of ["settings", "other"]) {
            const frameKey = `frame:${frameId}`;
            expect(node?.children?.[frameKey]?.visible).toBe(visible);
            expect(renderer.config.transforms[frameKey]?.visible).toBe(visible);
            expect(frameAxes.renderables.get(frameId)?.userData.settings.visible).toBe(visible);
          }
        }
      },
    );

    it("updates label size when labelSize setting is changed", () => {
      // Given: FrameAxes extension with a frame
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");
      const label = renderable?.userData.label;

      const setLineHeightSpy = vi.spyOn(label!, "setLineHeight");

      const action: SettingsTreeAction = {
        action: "update",
        payload: {
          path: ["transformSettings", "labelSize"],
          value: 0.5,
          input: "number",
        },
      };

      // When: Changing label size
      frameAxes.handleSettingsAction(action);

      // Then: Label line height should be updated
      expect(setLineHeightSpy).toHaveBeenCalledWith(0.5);
    });

    it("updates axis scale when axisSize setting is changed", () => {
      // Given: FrameAxes extension with a frame
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      const renderable = frameAxes.renderables.get("test_frame");
      const axis = renderable?.userData.axis;
      const scaleSpy = vi.spyOn(axis!.scale, "set");

      const action: SettingsTreeAction = {
        action: "update",
        payload: {
          path: ["transformSettings", "axisSize"],
          value: 2.0,
          input: "number",
        },
      };

      // When: Changing axis scale
      frameAxes.handleSettingsAction(action);

      // Then: Scale should be set to 2.0 for all axes
      expect(scaleSpy).toHaveBeenCalledWith(2.0, 2.0, 2.0);
    });

    it("updates frame visibility when visible setting is changed", () => {
      // Given: FrameAxes extension with a frame
      renderer.transformTree.getOrCreateFrame("test_frame");
      renderer.emit("transformTreeUpdated", renderer);

      const frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;

      const action: SettingsTreeAction = {
        action: "update",
        payload: {
          path: ["transforms", "frame:test_frame", "visible"],
          value: false,
          input: "boolean",
        },
      };

      // When: Changing frame visibility
      frameAxes.handleSettingsAction(action);

      // Then: Config should be updated
      expect(renderer.config.transforms["frame:test_frame"]?.visible).toBe(false);
    });
  });

  describe("manual calibration", () => {
    let frameAxes: FrameAxes;
    let published: TransformOffsets[];

    const update = (path: string[], value: unknown) => {
      frameAxes.handleSettingsAction({
        action: "update",
        payload: { path, value, input: "vec3" } as SettingsTreeAction["payload"] & {
          input: "vec3";
        },
      });
    };
    const lastPublished = () => published[published.length - 1]!;

    beforeEach(() => {
      document.body.appendChild(parent);
      // sensor is pitched 60 deg in the recording
      renderer.transformTree.addTransform(
        "sensor",
        "base",
        0n,
        new Transform([1, 0, 2], rpyDegreesToQuat([0, 60, 0])),
      );
      renderer.coordinateFrameList = renderer.transformTree.frameList();
      renderer.emit("transformTreeUpdated", renderer);
      // the mocked WebGLRenderer has no canvas; key handling looks up the panel through it
      Object.assign(renderer.gl, { domElement: canvas });
      renderer.updateConfig((draft) => {
        draft.scene.transforms = { editable: true, adjustStep: "fine" };
      });
      frameAxes = renderer.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes;
      published = [];
      renderer.on("setVariable", (name, value) => {
        if (name === TRANSFORM_OFFSETS_VARIABLE) {
          published.push(value as TransformOffsets);
        }
      });
    });

    afterEach(() => {
      parent.remove();
    });

    it("sets the offset from a typed result: 60 deg recorded, 61 deg typed -> 1 deg offset", () => {
      update(["transforms", "frame:sensor", "resultRpy"], [0, 61, 0]);

      const offset = lastPublished().frames.sensor!;
      expect(offset.xyz).toEqual([0, 0, 0]);
      expect(offset.rpy[1]).toBeCloseTo(1, 6);
      expect(renderer.transformTree.frame("sensor")?.offsetEulerDegrees?.[1]).toBeCloseTo(1, 6);
    });

    it("applies offsets published by another panel and can show the original", () => {
      const fromOtherPanel = { frames: { sensor: { xyz: [0.1, 0, 0], rpy: [0, 0, 0] } } };
      renderer.setVariables(new Map([[TRANSFORM_OFFSETS_VARIABLE, fromOtherPanel]]));
      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toEqual([0.1, 0, 0]);

      renderer.setVariables(
        new Map([[TRANSFORM_OFFSETS_VARIABLE, { ...fromOtherPanel, showOriginal: true }]]),
      );
      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toBeUndefined();
    });

    it("re-applies shared offsets to frames re-created after a clear, even when not editable", () => {
      renderer.updateConfig((draft) => {
        draft.scene.transforms = { editable: false };
      });
      const shared = { frames: { sensor: { xyz: [0.1, 0, 0], rpy: [0, 0, 0] } } };
      renderer.setVariables(new Map([[TRANSFORM_OFFSETS_VARIABLE, shared]]));

      // backward seek: the tree is cleared, the frame comes back as a new object
      renderer.transformTree.clear();
      renderer.emit("transformTreeUpdated", renderer);
      expect(renderer.transformTree.frame("sensor")).toBeUndefined(); // not re-created early
      renderer.transformTree.addTransform("sensor", "base", 0n, Transform.Identity());
      renderer.emit("transformTreeUpdated", renderer);

      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toEqual([0.1, 0, 0]);
    });

    it("applies another panel's write that arrives before its own echo", () => {
      update(["transforms", "frame:sensor", "xyzOffset"], [0.1, 0, 0]);
      const fromOtherPanel = { frames: { sensor: { xyz: [0.5, 0, 0], rpy: [0, 0, 0] } } };
      renderer.setVariables(new Map([[TRANSFORM_OFFSETS_VARIABLE, fromOtherPanel]]));
      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toEqual([0.5, 0, 0]);
    });

    it("ignores stale echoes of its own edits", () => {
      update(["transforms", "frame:sensor", "xyzOffset"], [0.1, 0, 0]);
      const first = lastPublished();
      update(["transforms", "frame:sensor", "xyzOffset"], [0.2, 0, 0]);
      renderer.setVariables(new Map([[TRANSFORM_OFFSETS_VARIABLE, first]]));
      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toEqual([0.2, 0, 0]);
    });

    it("nudges the keyboard frame with arrow keys and undoes with Ctrl+Z", () => {
      renderer.updateConfig((draft) => {
        draft.scene.transforms!.keyboardFrame = "sensor";
      });
      // jsdom has no pointer; treat the panel as hovered
      const matches = parent.matches.bind(parent);
      vi.spyOn(parent, "matches").mockImplementation((selector) =>
        selector === ":hover" ? true : matches(selector),
      );
      const press = (init: KeyboardEventInit) => {
        canvas.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
      };

      press({ key: "ArrowUp" });
      expect(lastPublished().frames.sensor?.xyz).toEqual([0.001, 0, 0]);
      press({ key: "ArrowLeft", altKey: true, shiftKey: true });
      expect(lastPublished().frames.sensor?.rpy).toEqual([0, 0, 0.1]);

      // rotation keys step the result angles shown in the settings: pitch 60 -> 60.01
      press({ key: "ArrowUp", altKey: true });
      const node = frameAxes.settingsNodes()[0]!.node.children!["frame:sensor"]!;
      const resultRpy = node.fields?.resultRpy?.value as number[];
      expect(resultRpy[0]).toBeCloseTo(0, 6);
      expect(resultRpy[1]).toBeCloseTo(60.01, 6);
      expect(resultRpy[2]).toBeCloseTo(0.1, 6);

      // presses within the coalescing window form one undo step
      press({ key: "z", ctrlKey: true });
      expect(lastPublished().frames).toEqual({});
    });

    it("moves a legacy per-panel offset into the shared offsets on first edit", () => {
      renderer.updateConfig((draft) => {
        draft.transforms["frame:sensor"] = { xyzOffset: [0.5, 0, 0] };
      });
      renderer.emit("transformTreeUpdated", renderer);
      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toEqual([0.5, 0, 0]);

      update(["transforms", "frame:sensor", "rpyCoefficient"], [0, 0, 2]);

      expect(lastPublished().frames.sensor).toEqual({ xyz: [0.5, 0, 0], rpy: [0, 0, 2] });
      expect(renderer.config.transforms["frame:sensor"]?.xyzOffset).toBeUndefined();
    });

    it("shows recorded, offset and result values in the settings", () => {
      update(["transforms", "frame:sensor", "rpyCoefficient"], [0, 1, 0]);
      const node = frameAxes.settingsNodes()[0]!.node.children!["frame:sensor"]!;
      expect(node.label?.trim()).toBe("sensor (adjusted)");
      expect(node.fields?.rpy?.value).toEqual([0, 60, 0]);
      const resultRpy = node.fields?.resultRpy?.value as number[];
      expect(resultRpy[1]).toBeCloseTo(61, 3);
    });

    it("shows and takes rotations in the extrinsic convention when set", () => {
      // Given: an intrinsic roll 10, pitch 20 offset, shown as extrinsic (ROS) angles
      update(["transforms", "frame:sensor", "rpyCoefficient"], [10, 20, 0]);
      renderer.updateConfig((draft) => {
        draft.scene.transforms = { ...draft.scene.transforms, rotationConvention: "extrinsic" };
      });

      // When
      const node = frameAxes.settingsNodes()[0]!.node.children!["frame:sensor"]!;
      const shownOffset = node.fields?.rpyCoefficient?.value as Vec3;
      update(["transforms", "frame:sensor", "rpyCoefficient"], shownOffset);

      // Then: the same rotation, so the stored intrinsic offset is unchanged
      expect(shownOffset[2]).not.toBeCloseTo(0, 1);
      const stored = lastPublished().frames.sensor!.rpy;
      expect(stored[0]).toBeCloseTo(10, 2);
      expect(stored[1]).toBeCloseTo(20, 2);
      expect(stored[2]).toBeCloseTo(0, 2);
    });

    it("attaches a frame without parent, calibrates it, and keeps it across a tree clear", () => {
      // Given: a sensor frame the recording gives no parent
      renderer.addCoordinateFrame("lidar");
      const lidarNode = () => frameAxes.settingsNodes()[0]!.node.children!["frame:lidar"]!;
      expect(lidarNode().fields?.parent?.input).toBe("select");

      // When: it is attached to "sensor" and its transform typed in
      update(["transforms", "frame:lidar", "parent"], "sensor");
      update(["transforms", "frame:lidar", "resultXyz"], [1, 2, 3]);

      // Then: the offset is the transform, shared through the layout variable
      expect(lastPublished().frames.lidar).toEqual({
        xyz: [1, 2, 3],
        rpy: [0, 0, 0],
        parent: "sensor",
      });
      expect(renderer.transformTree.frame("lidar")?.parent()?.id).toBe("sensor");
      expect(renderer.transformTree.frame("lidar")?.offsetPosition).toEqual([1, 2, 3]);
      expect(Object.keys(lidarNode().fields ?? {})).toEqual(["parent", "resultXyz", "resultRpy"]);

      // A backward seek clears the tree; the attachment comes back
      renderer.transformTree.clear();
      renderer.emit("transformTreeUpdated", renderer);
      expect(renderer.transformTree.frame("lidar")?.parent()?.id).toBe("sensor");
      expect(renderer.transformTree.frame("lidar")?.offsetPosition).toEqual([1, 2, 3]);

      // Detaching makes it a root again
      update(["transforms", "frame:lidar", "parent"], "");
      expect(lastPublished().frames.lidar).toBeUndefined();
      expect(renderer.transformTree.frame("lidar")?.parent()).toBeUndefined();
    });

    it("shares frames nothing connects with other panels until they are attached", () => {
      const unattached = () => allUnattachedFrames(useUnattachedFramesStore.getState());
      renderer.addCoordinateFrame("lidar");
      expect(unattached()).toEqual(["lidar"]); // base has a child, so it is no orphan

      update(["transforms", "frame:lidar", "parent"], "sensor");
      expect(unattached()).toEqual([]);

      update(["transforms", "frame:lidar", "parent"], "");
      expect(unattached()).toEqual(["lidar"]);
      renderer.dispose();
      expect(unattached()).toEqual([]);
      renderer = new Renderer({ ...defaultRendererProps, canvas }); // afterEach disposes it
    });

    it("adjustFrame makes a drag one undo step", () => {
      const at = (x: number) => ({ xyz: [x, 0, 0] as Vec3, rpy: [0, 0, 0] as Vec3 });
      frameAxes.adjustFrame("sensor", at(1), { isNewStep: true, isDragging: true });
      frameAxes.adjustFrame("sensor", at(2), { isNewStep: false, isDragging: true });
      // A second drag right after the first one is a step of its own
      frameAxes.adjustFrame("sensor", at(3), { isNewStep: true, isDragging: true });
      frameAxes.adjustFrame("sensor", at(4), { isNewStep: false, isDragging: true });
      expect(renderer.transformTree.frame("sensor")?.offsetPosition).toEqual([4, 0, 0]);

      frameAxes.undoAdjustment();
      expect(frameAxes.adjustment("sensor")?.offset?.xyz).toEqual([2, 0, 0]);
      frameAxes.undoAdjustment();
      expect(frameAxes.adjustment("sensor")?.offset).toBeUndefined();
      expect(frameAxes.canUndoAdjustment()).toBe(false);
    });

    it("redoes what was undone, until the next edit", () => {
      const at = (x: number) => ({ xyz: [x, 0, 0] as Vec3, rpy: [0, 0, 0] as Vec3 });
      const x = () => frameAxes.adjustment("sensor")?.offset?.xyz[0];
      vi.spyOn(canvas.parentElement!, "matches").mockReturnValue(true);
      const press = (init: KeyboardEventInit) => {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        canvas.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const undo = () => press({ key: "z", ctrlKey: true });
      const redo = () => press({ key: "Z", ctrlKey: true, shiftKey: true });
      frameAxes.adjustFrame("sensor", at(1), { isNewStep: true });
      frameAxes.adjustFrame("sensor", at(2), { isNewStep: true });
      expect(redo()).toBe(false); // Left to the layout's own redo

      undo();
      undo();
      expect(x()).toBeUndefined();
      expect(redo()).toBe(true);
      expect(x()).toBe(1);
      expect(press({ key: "y", ctrlKey: true })).toBe(true);
      expect(x()).toBe(2);
      undo();
      expect(x()).toBe(1);

      frameAxes.adjustFrame("sensor", at(5), { isNewStep: true });
      expect(redo()).toBe(false);
      expect(x()).toBe(5);

      // An edit in another panel counts too
      undo();
      expect(x()).toBe(1);
      renderer.setVariables(new Map([[TRANSFORM_OFFSETS_VARIABLE, { frames: { sensor: at(7) } }]]));
      expect(x()).toBe(7);
      expect(redo()).toBe(false);
      expect(x()).toBe(7);

      // A canceled drag is gone for good
      frameAxes.adjustFrame("sensor", at(6), { isNewStep: true });
      frameAxes.cancelAdjustment();
      expect(x()).toBe(7);
      expect(redo()).toBe(false);
    });

    it("undo waits for the end of a drag and brings a per-panel offset back", () => {
      renderer.updateConfig((draft) => {
        draft.transforms["frame:sensor"] = { xyzOffset: [0, 0.5, 0] };
      });
      const moved = { xyz: [0, 1, 0] as Vec3, rpy: [0, 0, 0] as Vec3 };
      frameAxes.isDragging = true;
      frameAxes.adjustFrame("sensor", moved, { isNewStep: true, isDragging: true });
      frameAxes.undoAdjustment();
      expect(frameAxes.adjustment("sensor")?.offset?.xyz).toEqual([0, 1, 0]);

      frameAxes.isDragging = false;
      frameAxes.undoAdjustment();
      expect(frameAxes.adjustment("sensor")?.offset?.xyz).toEqual([0, 0.5, 0]);
    });

    it("setAdjustedFrame hides that frame's axes and fades the others in place", () => {
      const axis = (frameId: string) => frameAxes.renderables.get(frameId)!.userData.axis;
      const { x: size } = axis("base").scale;
      const setOpacity = vi.spyOn(axis("base"), "setOpacity");
      frameAxes.setAdjustedFrame("sensor");
      expect(axis("sensor").visible).toBe(false);
      expect(axis("base").visible).toBe(true);
      expect(axis("base").scale.x).toBe(size);
      expect(setOpacity.mock.lastCall![0]).toBeLessThan(1);
      frameAxes.setHoveredFrame("base");
      expect(setOpacity).toHaveBeenLastCalledWith(1);

      frameAxes.setAdjustedFrame(undefined);
      expect(axis("sensor").visible).toBe(true);
    });

    it("gives a hovered frame the size and name color that a click keeps", () => {
      renderer.input.canvasSize.set(800, 600);
      const { axis, label } = frameAxes.renderables.get("sensor")!.userData;
      const setBackground = vi.spyOn(label, "setBackgroundColor");
      const look = () => {
        frameAxes.startFrame(0n, "base", "base");
        return [axis.scale.x, label.position.toArray(), setBackground.mock.lastCall];
      };
      const normal = look();
      frameAxes.setHoveredFrame("sensor");
      const hovered = look();
      frameAxes.setHoveredFrame(undefined);
      frameAxes.setAdjustedFrame("sensor");
      expect(look()).toEqual(hovered);
      expect(hovered[2]).not.toEqual(normal[2]);
    });

    it("adjustment gives nothing to move for a frame without a parent", () => {
      expect(frameAxes.adjustment("base")).toBeUndefined();
      expect(frameAxes.adjustment("sensor")?.parent).toBe("base");
    });

    it("shows one editable translation and rotation for a frame without an offset", () => {
      const node = frameAxes.settingsNodes()[0]!.node.children!["frame:sensor"]!;
      expect(Object.keys(node.fields ?? {})).toEqual([
        "parent",
        "age",
        "historySize",
        "resultXyz",
        "resultRpy",
      ]);
      expect(node.fields?.resultXyz?.label).toBe("Translation");
      expect(node.fields?.resultXyz?.readonly).toBe(false);
    });
  });
});

describe("setFrameOffsets", () => {
  it("bumps the tree version only when an offset changes, so cached poses are recomputed", () => {
    const tree = new TransformTree();
    tree.addTransform("child", "parent", 0n, new Transform([0, 0, 0], [0, 0, 0, 1]));
    const frame = tree.frame("child")!;
    const version = tree.version;

    setFrameOffsets(tree, frame, [1, 2, 3], undefined);
    expect(tree.version).toBe(version + 1);
    setFrameOffsets(tree, frame, [1, 2, 3], undefined); // same values in a new array
    expect(tree.version).toBe(version + 1);
    setFrameOffsets(tree, frame, [1, 2, 3], [0, 0, 90]);
    expect(tree.version).toBe(version + 2);
  });
});
