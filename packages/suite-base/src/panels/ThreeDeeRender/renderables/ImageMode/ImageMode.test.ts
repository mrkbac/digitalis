// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { HUDItemManager } from "@digitalis/suite-base/panels/ThreeDeeRender/HUDItemManager";
import type { ImageModeConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";
import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";

import { ImageMode } from "./ImageMode";
import type {
  ImageRenderable,
  ImageRenderableSettings,
  ImageUserData,
} from "../Images/ImageRenderable";

/** Records what ImageMode does with an overlay without decoding or touching the GPU */
class FakeRenderable extends THREE.Object3D {
  public override userData: ImageUserData;
  public override dispose = vi.fn();
  public update = vi.fn();
  public setCameraModel = vi.fn();
  public setRenderBehindScene = vi.fn();
  public flushPendingDecodes = vi.fn();
  public resetVideoForSeek = vi.fn();

  public constructor(userData: ImageUserData) {
    super();
    this.userData = userData;
  }

  public setImage(image: ImageUserData["image"]): void {
    this.userData.image = image;
  }

  public setSettings(settings: ImageRenderableSettings): void {
    this.userData.settings = settings;
  }
}

class TestImageMode extends ImageMode {
  public created = new Map<string, FakeRenderable>();

  public messageState() {
    return this.messageHandler.getRenderStateAndUpdateHUD();
  }

  protected override initRenderable(topicName: string, userData: ImageUserData): ImageRenderable {
    const renderable = new FakeRenderable(userData);
    this.created.set(topicName, renderable);
    return renderable as unknown as ImageRenderable;
  }
}

function makeRenderer(imageMode: ImageModeConfig) {
  const config = { imageMode };
  const topics = ["/image", "/mask", "/depth"].map((name) => ({
    name,
    schemaName: "foxglove.RawImage",
  }));
  return {
    config,
    topics,
    topicsByName: new Map(topics.map((topic) => [topic.name, topic])),
    customCameraModels: new Map(),
    hud: new HUDItemManager(() => {}),
    input: { canvasSize: { width: 100, height: 100 }, on: vi.fn() },
    labelPool: {},
    settings: {
      errors: {
        on: vi.fn(),
        off: vi.fn(),
        add: vi.fn(),
        remove: vi.fn(),
        errorIfFalse: vi.fn(),
        errors: { errorAtPath: vi.fn() },
      },
      setNodesForKey: vi.fn(),
    },
    on: vi.fn(),
    off: vi.fn(),
    getPixelRatio: () => 1,
    queueAnimationFrame: vi.fn(),
    setFollowFrameId: vi.fn(),
    disableImageOnlySubscriptionMode: vi.fn(),
    enableImageOnlySubscriptionMode: vi.fn(),
    normalizeFrameId: (frameId: string) => frameId,
    updateConfig: (update: (draft: typeof config) => void) => {
      update(config);
    },
  } as unknown as Renderer;
}

function rawImage(topic: string) {
  return {
    topic,
    schemaName: "foxglove.RawImage",
    receiveTime: { sec: 1, nsec: 0 },
    sizeInBytes: 4,
    message: {
      timestamp: { sec: 1, nsec: 0 },
      frame_id: "camera",
      width: 1,
      height: 1,
      encoding: "rgba8",
      step: 4,
      data: new Uint8Array(4),
    },
  };
}

describe("ImageMode image overlays", () => {
  it("creates, stacks, restyles and removes overlay renderables", () => {
    const renderer = makeRenderer({
      imageTopic: "/image",
      overlays: {
        "/mask": { visible: true, opacity: 0.25, blendMode: "multiply" },
        "/depth": { visible: true, colorMode: "colormap" },
      },
    });
    const imageMode = new TestImageMode(renderer);
    const sub = imageMode
      .getSubscriptions()
      .find((s) => s.type === "schema" && s.schemaNames.has("foxglove.RawImage"))!.subscription;
    expect(sub.shouldSubscribe?.("/mask")).toBe(true);

    for (const topic of ["/image", "/depth", "/mask"]) {
      sub.handler(rawImage(topic) as never);
    }

    const mask = imageMode.created.get("/mask")!;
    const depth = imageMode.created.get("/depth")!;
    expect(mask.parent).toBe(imageMode);
    // Stacked in the order the overlays were configured, not the order messages arrived
    expect(mask.userData.settings.overlay).toMatchObject({
      order: 0,
      opacity: 0.25,
      blendMode: "multiply",
    });
    expect(depth.userData.settings.overlay?.order).toBe(1);
    // Decode options stay at the top level, the style only under `overlay`
    expect(depth.userData.settings.colorMode).toBe("colormap");
    expect(depth.userData.settings).not.toHaveProperty("opacity");

    imageMode.handleSettingsAction({
      action: "update",
      payload: { path: ["imageOverlays", "/depth", "opacity"], input: "slider", value: 0.8 },
    });
    expect(depth.userData.settings.overlay?.opacity).toBe(0.8);
    expect(depth.update).toHaveBeenCalled();

    imageMode.handleSettingsAction({
      action: "update",
      payload: { path: ["imageOverlays", "/mask", "visible"], input: "boolean", value: false },
    });
    expect(mask.dispose).toHaveBeenCalledOnce();
    expect(mask.parent).toBeNull();
    expect(sub.shouldSubscribe?.("/mask")).toBe(false);

    // A later mask message is not drawn while hidden
    imageMode.created.delete("/mask");
    sub.handler(rawImage("/mask") as never);
    expect(imageMode.created.has("/mask")).toBe(false);
  });
});

function calibration(topic: string) {
  return {
    topic,
    schemaName: "foxglove.CameraCalibration",
    receiveTime: { sec: 1, nsec: 0 },
    sizeInBytes: 0,
    message: {
      timestamp: { sec: 1, nsec: 0 },
      frame_id: "camera",
      width: 1,
      height: 1,
      distortion_model: "",
      D: [],
      K: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      P: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    },
  };
}

function imageModeWithTopics(config: ImageModeConfig, topicNames: string[]) {
  const renderer = makeRenderer(config);
  const topics = topicNames.map((name) => ({
    name,
    schemaName: name.endsWith("calibration") ? "foxglove.CameraCalibration" : "foxglove.RawImage",
  }));
  Object.assign(renderer, {
    topics,
    topicsByName: new Map(topics.map((t) => [t.name, t])),
  });
  const imageMode = new TestImageMode(renderer);
  const subscription = (schemaName: string) =>
    imageMode.getSubscriptions().find((s) => s.type === "schema" && s.schemaNames.has(schemaName))!
      .subscription;
  const deliver = (imageTopic: string, calibrationTopic: string) => {
    subscription("foxglove.RawImage").handler(rawImage(imageTopic) as never);
    subscription("foxglove.CameraCalibration").handler(calibration(calibrationTopic) as never);
  };
  const update = (key: string, value: unknown) => {
    imageMode.handleSettingsAction({
      action: "update",
      payload: {
        path: ["imageMode", key],
        input: "boolean",
        value: value as boolean,
      },
    });
  };
  return { renderer, imageMode, deliver, update };
}

describe("ImageMode topic selection", () => {
  // Paused playback never delivers the messages again, so a setting change must keep them
  it("keeps the image and calibration on the first setting change after auto-selecting topics", () => {
    const { renderer, imageMode, deliver, update } = imageModeWithTopics({}, [
      "/camera/image",
      "/camera/calibration",
    ]);
    // A panel without saved topics picks them when the recording's topics arrive
    const onTopicsChanged = vi
      .mocked(renderer)
      .on.mock.calls.find(([event]) => event === "topicsChanged")![1];
    onTopicsChanged(renderer);
    expect(renderer.config.imageMode).toMatchObject({
      imageTopic: "/camera/image",
      calibrationTopic: "/camera/calibration",
    });
    deliver("/camera/image", "/camera/calibration");
    const before = imageMode.messageState();
    expect(before.image?.topic).toBe("/camera/image");
    expect(before.cameraInfo).toBeDefined();

    update("flipHorizontal", true);

    const state = imageMode.messageState();
    expect(state.image?.topic).toBe("/camera/image");
    expect(state.cameraInfo).toBeDefined();
  });

  it("keeps the calibration picked for a new image topic on the next setting change", () => {
    const { renderer, imageMode, deliver, update } = imageModeWithTopics(
      { imageTopic: "/a/image", calibrationTopic: "/a/calibration" },
      ["/a/image", "/a/calibration", "/b/image", "/b/calibration"],
    );
    update("imageTopic", "/b/image");
    expect(renderer.config.imageMode.calibrationTopic).toBe("/b/calibration");
    deliver("/b/image", "/b/calibration");

    update("flipHorizontal", true);

    const state = imageMode.messageState();
    expect(state.image?.topic).toBe("/b/image");
    expect(state.cameraInfo).toBeDefined();
  });
});
