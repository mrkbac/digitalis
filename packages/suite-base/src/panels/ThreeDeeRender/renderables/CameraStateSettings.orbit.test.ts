/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

// With the real orbit controls, which CameraStateSettings.test.ts replaces

import * as THREE from "three";
import type { Mock } from "vitest";
import { setupVitestCanvasMock } from "vitest-canvas-mock";

import { Asset } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import { DEFAULT_CAMERA_STATE } from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import { DEFAULT_PUBLISH_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/PublishSettings";

import { RendererConfig } from "../IRenderer";
import { CameraStateSettings } from "./CameraStateSettings";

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

vi.mock(
  "three/webgpu",
  async () => await (await import("../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);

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

it("reads back camera angles that are set while the view is held", () => {
  // Given a held view turned by an offset of its frame
  setupVitestCanvasMock();
  const parent = document.createElement("div");
  const canvas = document.createElement("canvas");
  Object.defineProperties(canvas, { clientWidth: { value: 400 }, clientHeight: { value: 400 } });
  parent.appendChild(canvas);
  const renderer = new Renderer({ ...defaultRendererProps, canvas });
  const identity = { x: 0, y: 0, z: 0, w: 1 };
  const handler = new CameraStateSettings(renderer, canvas, 1);
  // Held before that frame came
  handler.holdView();
  renderer.addTransform("map", "base_link", 0n, { x: 5, y: 0, z: 0 }, identity);
  handler.setCameraState({ ...DEFAULT_CAMERA_STATE, phi: 20 });
  handler.startFrame(0n, "base_link", "map");
  const frame = renderer.transformTree.frame("base_link")!;
  frame.offsetEulerDegrees = [30, 0, 0];
  frame.offsetPosition = [0, 5, 0];
  handler.startFrame(0n, "base_link", "map");
  const turned = handler.getActiveCamera().parent!.quaternion;
  expect(turned.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.PI / 6);

  // When
  handler.setCameraState({ ...DEFAULT_CAMERA_STATE, phi: 35, thetaOffset: 10 });

  // Then
  expect(handler.getCameraState().phi).toBeCloseTo(35);
  expect(handler.getCameraState().thetaOffset).toBeCloseTo(10);
  // A scroll by nothing makes the controls point the camera again
  canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 0, shiftKey: true }));
  const { quaternion } = handler.getActiveCamera().clone();
  handler.dispose();
  // And the camera points as it does without the offset
  const plain = new CameraStateSettings(renderer, canvas, 1);
  plain.setCameraState({ ...DEFAULT_CAMERA_STATE, phi: 35, thetaOffset: 10 });
  expect(quaternion.angleTo(plain.getActiveCamera().quaternion)).toBeCloseTo(0);
  plain.dispose();
  renderer.dispose();
  (console.warn as Mock).mockClear(); // From the renderer without a GPU
});
