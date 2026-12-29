// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import type { ICameraModel } from "@digitalis/suite";

import { Images } from "./Images";
import type { Renderer } from "../Renderer";
import { makePose } from "../transforms";
import type { ImageRenderable } from "./Images/ImageRenderable";

function hiddenRenderable() {
  return Object.assign(new THREE.Object3D(), {
    userData: { topic: "hidden", settings: { visible: false }, settingsPath: ["topics", "hidden"] },
    dispose: vi.fn(),
    flushPendingDecodes: vi.fn(),
  }) as unknown as ImageRenderable & {
    dispose: ReturnType<typeof vi.fn>;
    flushPendingDecodes: ReturnType<typeof vi.fn>;
  };
}

describe("Images", () => {
  it("disposes the renderable of a hidden topic instead of keeping its texture and decoder", () => {
    const renderer = {
      on: vi.fn(),
      off: vi.fn(),
      topics: [],
      customCameraModels: new Map(),
      config: { topics: {} },
      settings: { errors: { clearPath: vi.fn() }, setNodesForKey: vi.fn() },
    } as unknown as Renderer;
    const images = new Images(renderer);
    const hidden = hiddenRenderable();
    images.renderables.set("hidden", hidden);
    images.add(hidden);

    images.startFrame(0n, "frame", "frame");

    expect(hidden.dispose).toHaveBeenCalledTimes(1);
    expect(images.renderables.size).toBe(0);
    expect(hidden.parent).toBeNull();
  });

  it.each(["/camera/color", "/camera/color/image_raw/compressed"])(
    "keeps hidden paint camera %s subscribed and applies calibration when shown",
    (topic) => {
      const renderer = {
        on: vi.fn(),
        off: vi.fn(),
        topics: [{ name: "/camera/color/camera_info", schemaName: "sensor_msgs/CameraInfo" }],
        customCameraModels: new Map(),
        transformTree: { apply: vi.fn(() => makePose()) },
        updateConfig: vi.fn(),
        config: {
          topics: {
            "/cloud": { visible: true, colorCameraTopic: topic },
            [topic]: { visible: false },
          },
        },
        settings: {
          errors: { clearPath: vi.fn(), remove: vi.fn(), removeFromTopic: vi.fn() },
          setNodesForKey: vi.fn(),
        },
      } as unknown as Renderer;
      const images = new Images(renderer);
      const subscriptions = images.getSubscriptions();
      const calibration = subscriptions.find(
        (sub) => sub.type === "schema" && sub.schemaNames.has("sensor_msgs/CameraInfo"),
      )!;
      const video = subscriptions.find(
        (sub) => sub.type === "schema" && sub.schemaNames.has("foxglove.CompressedVideo"),
      )!;
      expect(video.subscription.shouldSubscribe?.(topic)).toBe(true);
      expect(calibration.subscription.shouldSubscribe?.("/camera/color/camera_info")).toBe(true);

      const hidden = hiddenRenderable();
      hidden.userData.topic = topic;
      hidden.userData.pose = makePose();
      const setCameraModel = vi.fn();
      const update = vi.fn(() => {
        expect(setCameraModel).toHaveBeenCalledOnce();
      });
      Object.assign(hidden, { setSettings: vi.fn(), setCameraModel, update });
      images.renderables.set(topic, hidden);
      images.add(hidden);
      images.startFrame(0n, "frame", "frame");

      expect(hidden.dispose).not.toHaveBeenCalled();
      expect(hidden.flushPendingDecodes).toHaveBeenCalledTimes(1);
      expect(hidden.visible).toBe(false);

      calibration.subscription.handler({
        topic: "/camera/color/camera_info",
        receiveTime: { sec: 0, nsec: 0 },
        message: {
          width: 1,
          height: 1,
          K: [1, 0, 0, 0, 1, 0, 0, 0, 1],
          P: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
        },
      } as never);
      expect(setCameraModel).not.toHaveBeenCalled();
      hidden.userData.settings.visible = true;
      images.startFrame(0n, "frame", "frame");

      expect(hidden.userData.settings.cameraInfoTopic).toBe("/camera/color/camera_info");
      expect(update).toHaveBeenCalledOnce();
      expect(hidden.visible).toBe(true);
    },
  );

  describe("depth map RGB topic", () => {
    const config = {
      topics: {
        "/depth": { visible: true, renderMode: "pointCloud", siblingRgbTopic: "/color" },
        "/other": { visible: false },
      },
    };
    function makeImages() {
      const renderer = {
        on: vi.fn(),
        off: vi.fn(),
        topics: [],
        customCameraModels: new Map(),
        config,
        settings: { errors: { clearPath: vi.fn() }, setNodesForKey: vi.fn() },
      } as unknown as Renderer;
      return new Images(renderer);
    }
    const rosImageSubscription = (images: Images) =>
      images
        .getSubscriptions()
        .find((sub) => sub.type === "schema" && sub.schemaNames.has("sensor_msgs/Image"))!
        .subscription;

    it("subscribes to the RGB topic of a visible depth map", () => {
      const shouldSubscribe = rosImageSubscription(makeImages()).shouldSubscribe!;
      expect(shouldSubscribe("/depth")).toBe(true);
      expect(shouldSubscribe("/color")).toBe(true);
      expect(shouldSubscribe("/other")).toBe(false);
    });

    it("hands RGB images to the depth map without drawing them itself", () => {
      const images = makeImages();
      const setColorImage = vi.fn();
      const depth = Object.assign(new THREE.Object3D(), {
        userData: { topic: "/depth", settings: config.topics["/depth"] },
        setColorImage,
      }) as unknown as ImageRenderable;
      images.renderables.set("/depth", depth);

      rosImageSubscription(images).handler({
        topic: "/color",
        receiveTime: { sec: 0, nsec: 0 },
        message: {
          header: { frame_id: "camera", stamp: { sec: 0, nsec: 0 } },
          encoding: "rgb8",
          width: 1,
          height: 1,
          step: 3,
          data: new Uint8Array(3),
        },
      } as never);

      expect(setColorImage).toHaveBeenCalledTimes(1);
      expect(images.renderables.has("/color")).toBe(false);
    });
  });

  function setupCamera(distortionModel: string) {
    const config = { topics: { "/cam": { visible: true, cameraInfoTopic: "/info" } } };
    const addToTopic = vi.fn();
    const removeFromTopic = vi.fn();
    const renderer = {
      on: vi.fn(),
      off: vi.fn(),
      topics: [{ name: "/info", schemaName: "sensor_msgs/CameraInfo" }],
      customCameraModels: new Map(),
      config,
      // A copy, as the renderer's immer update leaves the previous settings untouched
      updateConfig: (update: (draft: Renderer["config"]) => void) => {
        const draft = structuredClone(renderer.config);
        update(draft);
        renderer.config = draft;
      },
      settings: {
        errors: { clearPath: vi.fn(), removeFromTopic, addToTopic },
        setNodesForKey: vi.fn(),
      },
    } as unknown as Renderer;
    const images = new Images(renderer);
    const userData: {
      topic: string;
      settings: unknown;
      cameraModel?: ICameraModel;
      cameraInfo?: unknown;
    } = {
      topic: "/cam",
      settings: config.topics["/cam"],
    };
    const setCameraModel = vi.fn((model: ICameraModel) => {
      userData.cameraModel = model;
    });
    const renderable = Object.assign(new THREE.Object3D(), {
      userData,
      setSettings(settings: unknown) {
        userData.settings = settings;
      },
      setCameraModel,
      update: vi.fn(),
    });
    images.renderables.set("/cam", renderable as unknown as ImageRenderable);
    images
      .getSubscriptions()
      .find((sub) => sub.type === "schema" && sub.schemaNames.has("sensor_msgs/CameraInfo"))!
      .subscription.handler({
        topic: "/info",
        receiveTime: { sec: 0, nsec: 0 },
        message: {
          header: { frame_id: "camera", stamp: { sec: 0, nsec: 0 } },
          width: 640,
          height: 480,
          distortion_model: distortionModel,
          D: [-0.3, 0.1, 0, 0, 0],
          K: [500, 0, 320, 0, 500, 240, 0, 0, 1],
          R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
          P: [500, 0, 320, 0, 0, 500, 240, 0, 0, 0, 1, 0],
        },
      } as never);
    const cornerX = () =>
      setCameraModel.mock.lastCall![0].projectPixelTo3dPlane({ x: 0, y: 0, z: 0 }, { x: 0, y: 0 })
        .x;
    const setSetting = (key: string, value: string) => {
      images.handleSettingsAction({
        action: "update",
        payload: { path: ["topics", "/cam", key], input: "select", value },
      });
    };
    return { userData, setCameraModel, addToTopic, removeFromTopic, cornerX, setSetting };
  }

  it("rebuilds the camera model when a topic's image geometry changes", () => {
    const { userData, setCameraModel, addToTopic, removeFromTopic, cornerX, setSetting } =
      setupCamera("unsupported");

    // The raw model can't be built for an unsupported distortion model
    expect(setCameraModel).not.toHaveBeenCalled();
    setSetting("imageGeometry", "rectified");
    expect(cornerX()).toBeCloseTo(-320 / 500, 9);
    const { cameraInfo } = userData;
    expect(cameraInfo).toBeDefined();

    // A failed rebuild keeps the calibration (and its frame) for the renderable
    setSetting("imageGeometry", "raw");
    expect(setCameraModel).toHaveBeenCalledOnce();
    expect(userData.cameraInfo).toBe(cameraInfo);
    expect(addToTopic).toHaveBeenCalledWith(
      "/cam",
      expect.anything(),
      expect.stringContaining("unsupported"),
    );

    // Back to the cached rectified model, which clears the failed build's error
    const [, errorKey] = addToTopic.mock.lastCall!;
    removeFromTopic.mockClear();
    setSetting("imageGeometry", "rectified");
    expect(setCameraModel).toHaveBeenCalledOnce();
    expect(removeFromTopic).toHaveBeenCalledWith("/cam", errorKey);
  });

  it("rebuilds the camera model for a geometry changed while another calibration topic was selected", () => {
    const { cornerX, setSetting } = setupCamera("plumb_bob");
    setSetting("imageGeometry", "raw");
    const rawCornerX = cornerX();
    expect(rawCornerX).not.toBeCloseTo(-320 / 500, 3);

    setSetting("cameraInfoTopic", "/other");
    setSetting("imageGeometry", "rectified");
    setSetting("cameraInfoTopic", "/info");
    expect(cornerX()).toBeCloseTo(-320 / 500, 9);
  });
});
