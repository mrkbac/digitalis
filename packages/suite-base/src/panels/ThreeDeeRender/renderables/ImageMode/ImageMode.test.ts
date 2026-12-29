// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import type { ICameraModel } from "@digitalis/suite";
import { HUDItemManager } from "@digitalis/suite-base/panels/ThreeDeeRender/HUDItemManager";
import type { ImageModeConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";
import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";

import { createGeometry } from "../Images/ImageRenderable";
import type {
  ImageRenderable,
  ImageRenderableSettings,
  ImageUserData,
} from "../Images/ImageRenderable";
import { ImageMode } from "./ImageMode";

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
      overlayTopics: [
        { id: "a", topic: "/mask", visible: true, opacity: 0.25, blendMode: "multiply" },
        { id: "b", topic: "/depth", visible: true, colorMode: "colormap" },
      ],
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

function calibrationMessage(topic: string) {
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
    subscription("foxglove.CameraCalibration").handler(
      calibrationMessage(calibrationTopic) as never,
    );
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

describe("ImageMode dropped image topic", () => {
  // A new panel takes its topic as a drop after it has auto-selected the first image topic
  it("shows the dropped image topic with its calibration", () => {
    const { renderer, imageMode, deliver } = imageModeWithTopics({}, [
      "/camera_front/image",
      "/camera_front/calibration",
      "/camera_rear/image",
      "/camera_rear/calibration",
    ]);
    expect(renderer.config.imageMode.imageTopic).toBe("/camera_front/image");

    imageMode.handleDropPath({
      path: "/camera_rear/image",
      topicName: "/camera_rear/image",
      rootSchemaName: "foxglove.RawImage",
      isTopic: true,
      isLeaf: false,
    });
    expect(renderer.config.imageMode).toMatchObject({
      imageTopic: "/camera_rear/image",
      calibrationTopic: "/camera_rear/calibration",
    });
    deliver("/camera_rear/image", "/camera_rear/calibration");

    const state = imageMode.messageState();
    expect(state.image?.topic).toBe("/camera_rear/image");
    expect(state.cameraInfo).toBeDefined();
  });
});

describe("ImageMode overlay dropped as the image", () => {
  // Paused, no other message arrives: images swap between the image and a visible overlay
  it.each([false, true])("swaps the image and overlay images, synchronize %s", (synchronize) => {
    const front = "/camera_front/image";
    const rear = "/camera_rear/image";
    const { imageMode } = imageModeWithTopics(
      {
        synchronize,
        imageTopic: front,
        overlayTopics: [
          { id: "a", topic: front, visible: true },
          { id: "b", topic: rear, visible: true },
        ],
      },
      [front, rear],
    );
    const sub = imageMode
      .getSubscriptions()
      .find((s) => s.type === "schema" && s.schemaNames.has("foxglove.RawImage"))!.subscription;
    sub.handler(rawImage(front) as never);
    sub.handler(rawImage(rear) as never);
    const drop = (topic: string) => {
      imageMode.handleDropPath({
        path: topic,
        topicName: topic,
        rootSchemaName: "foxglove.RawImage",
        isTopic: true,
        isLeaf: false,
      });
    };

    drop(rear);
    let state = imageMode.messageState();
    expect(state.image?.topic).toBe(rear);
    expect([...(state.overlaysByTopic?.keys() ?? [])]).toEqual([front]);

    drop(front);
    state = imageMode.messageState();
    expect(state.image?.topic).toBe(front);
    expect([...(state.overlaysByTopic?.keys() ?? [])]).toEqual([rear]);
  });
});

describe("ImageMode image geometry", () => {
  const calibration = {
    topic: "/calibration",
    schemaName: "foxglove.CameraCalibration",
    receiveTime: { sec: 1, nsec: 0 },
    sizeInBytes: 0,
    message: {
      timestamp: { sec: 1, nsec: 0 },
      frame_id: "camera",
      width: 640,
      height: 480,
      distortion_model: "plumb_bob",
      D: [-0.3, 0.1, 0, 0, 0],
      K: [500, 0, 320, 0, 500, 240, 0, 0, 1],
      R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      P: [500, 0, 320, 0, 0, 500, 240, 0, 0, 0, 1, 0],
    },
  };

  function cornerRayX(renderable: FakeRenderable): number {
    const model = renderable.setCameraModel.mock.lastCall![0];
    return model.projectPixelTo3dPlane({ x: 0, y: 0, z: 0 }, { x: 0, y: 0 }).x;
  }

  function setup(imageMode: ImageModeConfig) {
    const renderer = makeRenderer(imageMode);
    (renderer.topics as { name: string; schemaName: string }[]).push({
      name: "/calibration",
      schemaName: "foxglove.CameraCalibration",
    });
    const mode = new TestImageMode(renderer);
    const handle = (event: { topic: string; schemaName: string }) => {
      mode
        .getSubscriptions()
        .find((s) => s.type === "schema" && s.schemaNames.has(event.schemaName))!
        .subscription.handler(event as never);
    };
    return { renderer, imageMode: mode, handle };
  }

  it("keeps the raw model by default and switches per image topic", () => {
    const { renderer, imageMode, handle } = setup({
      imageTopic: "/image",
      calibrationTopic: "/calibration",
    });
    handle(calibration);
    handle(rawImage("/image"));
    const image = imageMode.created.get("/image")!;
    // Raw: the corner is undistorted, so it lands outside P's -320/500
    expect(cornerRayX(image)).not.toBeCloseTo(-320 / 500, 3);

    imageMode.handleSettingsAction({
      action: "update",
      payload: { path: ["imageMode", "imageGeometry"], input: "select", value: "rectified" },
    });
    expect(renderer.config.imageMode.imageGeometry).toEqual({ "/image": "rectified" });
    expect(cornerRayX(image)).toBeCloseTo(-320 / 500, 9);

    // Another image topic has its own (default raw) geometry
    imageMode.handleSettingsAction({
      action: "update",
      payload: { path: ["imageMode", "imageTopic"], input: "select", value: "/mask" },
    });
    handle(rawImage("/mask"));
    expect(cornerRayX(imageMode.created.get("/mask")!)).not.toBeCloseTo(-320 / 500, 3);
  });

  it("marks a pixel where the mesh draws it", () => {
    const { imageMode, handle } = setup({
      imageTopic: "/image",
      calibrationTopic: "/calibration",
    });
    const wideCalibration = {
      ...calibration,
      message: {
        ...calibration.message,
        width: 3840,
        height: 2160,
        D: [],
        K: [2000, 0, 1920, 0, 2000, 1080, 0, 0, 1],
        P: [2000, 0, 1920, 0, 0, 2000, 1080, 0, 0, 0, 1, 0],
      },
    };
    handle(wideCalibration);
    handle(rawImage("/image"));
    const image = imageMode.created.get("/image")!;
    const model: ICameraModel = image.setCameraModel.mock.lastCall![0];
    image.userData.mesh = new THREE.Mesh(
      createGeometry(model, { distance: 1, planarProjectionFactor: 1 }),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
    );
    Object.assign(image, {
      getDecodedImage: () => ({ width: 3840, height: 2160 }),
      decodedImageTime: 1n,
    });

    imageMode.handleResize(100, 100, 1);
    imageMode.getActiveCamera().updateMatrixWorld();
    const pixel = { topic: "/image", width: 3840, height: 2160, x: 3740, y: 2000 };
    expect(imageMode.pixelAt(imageMode.pixelOnCanvas(pixel)!)).toEqual(pixel);

    // Selecting the image moves it to another layer
    image.userData.mesh.layers.set(1);
    expect(imageMode.pixelAt(imageMode.pixelOnCanvas(pixel)!)).toEqual(pixel);
  });

  it("uses the new image topic's geometry when the topic changes without a settings action", () => {
    const { renderer, imageMode, handle } = setup({
      imageTopic: "/mask",
      calibrationTopic: "/calibration",
      imageGeometry: { "/image": "rectified" },
    });
    handle(calibration);
    handle(rawImage("/mask"));
    // The main image renderable, reused for the next topic
    const image = imageMode.created.get("/mask")!;
    expect(cornerRayX(image)).not.toBeCloseTo(-320 / 500, 3);

    // As a layout edit does: only the config changes
    renderer.updateConfig((draft) => {
      draft.imageMode.imageTopic = "/image";
    });
    handle(rawImage("/image"));
    expect(cornerRayX(image)).toBeCloseTo(-320 / 500, 9);
  });

  it("rebuilds a model that failed to build when the geometry changes", () => {
    const { imageMode, handle } = setup({ imageTopic: "/image", calibrationTopic: "/calibration" });
    const unsupported = {
      ...calibration,
      message: { ...calibration.message, distortion_model: "unsupported" },
    };
    handle(unsupported);
    handle(rawImage("/image"));
    const image = imageMode.created.get("/image")!;
    expect(image.setCameraModel).not.toHaveBeenCalled();

    imageMode.handleSettingsAction({
      action: "update",
      payload: { path: ["imageMode", "imageGeometry"], input: "select", value: "rectified" },
    });
    expect(cornerRayX(image)).toBeCloseTo(-320 / 500, 9);
  });
});

describe("ImageMode touch gestures", () => {
  function inputHandler(renderer: Renderer, event: string) {
    const { input } = renderer as unknown as { input: { on: ReturnType<typeof vi.fn> } };
    const call = input.on.mock.calls.find(([name]) => name === event);
    return call![1] as (...args: unknown[]) => void;
  }

  it("double tap zooms in, and resets a zoomed view", () => {
    const renderer = makeRenderer({});
    const imageMode = new TestImageMode(renderer);
    const doubleTap = inputHandler(renderer, "doubletap");

    doubleTap(new THREE.Vector2(20, 30));
    expect(imageMode.hasModifiedView()).toBe(true);
    doubleTap(new THREE.Vector2(20, 30));
    expect(imageMode.hasModifiedView()).toBe(false);
  });

  it("pinch zooms and pans the view", () => {
    const renderer = makeRenderer({});
    const imageMode = new TestImageMode(renderer);

    inputHandler(renderer, "pinch")(new THREE.Vector2(50, 50), 1.5, new THREE.Vector2(5, 0));
    expect(imageMode.hasModifiedView()).toBe(true);
    const { queueAnimationFrame } = renderer as unknown as { queueAnimationFrame: () => void };
    expect(queueAnimationFrame).toHaveBeenCalled();
  });
});
