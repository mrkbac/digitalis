// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { toNanoSec } from "@foxglove/rostime";
import * as _ from "lodash-es";
import * as THREE from "three";

import { filterMap } from "@digitalis/den/collection";
import { selectCameraModel, type ImageGeometry } from "@digitalis/den/image";
import { CameraModelsMap } from "@digitalis/den/image/types";
import Logger from "@digitalis/log";
import { ICameraModel, Immutable, MessageEvent, SettingsTreeAction, Topic } from "@digitalis/suite";
import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import type { PanelMenuItem } from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import { Path } from "@digitalis/suite-base/panels/ThreeDeeRender/LayerErrors";
import { IMAGE_BUTTONS } from "@digitalis/suite-base/panels/ThreeDeeRender/buttons";
import {
  makeTrackpadScrollDetector,
  wheelZoomRatio,
} from "@digitalis/suite-base/panels/ThreeDeeRender/camera";
import {
  COMPRESSED_VIDEO_DATATYPES,
  COMPRESSED_IMAGE_DATATYPES,
  RAW_IMAGE_DATATYPES,
} from "@digitalis/suite-base/panels/ThreeDeeRender/foxglove";
import {
  CALIBRATION_TOPIC_PATH,
  CALIBRATION_TOPIC_UNAVAILABLE,
  CAMERA_MODEL,
  DEFAULT_FOCAL_LENGTH,
  IMAGE_MODE_HUD_GROUP_ID,
  IMAGE_TOPIC_DIFFERENT_FRAME,
  IMAGE_TOPIC_PATH,
  IMAGE_TOPIC_UNAVAILABLE,
  MISSING_CAMERA_INFO,
  NO_IMAGE_TOPICS_HUD_ITEM,
  REMOVE_IMAGE_TIMEOUT_MS,
  BOTH_TOPICS_DO_NOT_EXIST_HUD_ITEM_ID,
  IMAGE_TOPIC_DOES_NOT_EXIST_HUD_ITEM_ID,
  CALIBRATION_TOPIC_DOES_NOT_EXIST_HUD_ITEM_ID,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/constants";
import {
  ALL_SUPPORTED_CALIBRATION_SCHEMAS,
  ALL_SUPPORTED_IMAGE_SCHEMAS,
  SUPPORTED_RAW_IMAGE_SCHEMAS,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/schemas";
import {
  ConfigWithDefaults,
  ImageModeEventMap,
  ImagePixel,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/types";
import {
  IMAGE_DEPTH_OFFSET,
  IMAGE_RENDERABLE_DEFAULT_SETTINGS,
  ImageRenderable,
  ImageRenderableSettings,
  ImageUserData,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/ImageRenderable";
import {
  AnyImage,
  CompressedVideo,
  getFrameIdFromImage,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/ImageTypes";
import { isCompressedDepthFormat } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/decodeCompressedDepth";
import { filterCompressedVideoQueue } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/filterCompressedVideoQueue";
import type { PixelValue } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/Images/pixelValue";
import {
  cameraInfosEqual,
  normalizeCameraInfo,
  projectPixel,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/projections";
import { DEFAULT_IMAGE_CONFIG } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/imageMode";
import { t3D } from "@digitalis/suite-base/panels/ThreeDeeRender/t3D";
import { makePose, AnyFrameId } from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";
import {
  copyPng,
  downloadPng,
  imageFileName,
  orientedImageToPng,
} from "@digitalis/suite-base/panels/shared/imageExport";
import { toError } from "@digitalis/suite-base/util/toError";

import { ImageModeCamera } from "./ImageModeCamera";
import { MessageHandler, MessageRenderState } from "./MessageHandler";
import { ImageAnnotations } from "./annotations/ImageAnnotations";
import type { AnyRendererSubscription, ImageModeConfig } from "../../IRenderer";
import type { Renderer } from "../../Renderer";
import { PartialMessageEvent, SceneExtension, onlyLastByTopicMessage } from "../../SceneExtension";
import { SettingsTreeEntry } from "../../SettingsManager";
import {
  IMAGE_DATATYPES as ROS_IMAGE_DATATYPES,
  COMPRESSED_IMAGE_DATATYPES as ROS_COMPRESSED_IMAGE_DATATYPES,
  CameraInfo,
} from "../../ros";
import {
  findImageOverlay,
  DEFAULT_IMAGE_OVERLAY_STYLE,
  imageModeSettingsNode,
  imageOverlayNode,
  imageOverlaysRootNode,
} from "../../settingsNodes/imageMode";
import { topicIsConvertibleToSchema } from "../../topicIsConvertibleToSchema";
import { ICameraHandler } from "../ICameraHandler";
import { nextCalibrationTopic, sortPrefixMatchesToFront } from "../Images/topicPrefixMatching";

const log = Logger.getLogger(__filename);

const MISSING_SYNCHRONIZED_OVERLAY = "MISSING_SYNCHRONIZED_OVERLAY";

const tempPanOffset = new THREE.Vector2();
const tempWheelDelta = new THREE.Vector2();
const tempNdc = new THREE.Vector2();
const tempPoint = new THREE.Vector3();
const tempRaycaster = new THREE.Raycaster();
/** Zoom factor of a double tap on an unzoomed image */
const DOUBLE_TAP_ZOOM = 2.5;

export class ImageMode
  extends SceneExtension<ImageRenderable, ImageModeEventMap>
  implements ICameraHandler
{
  public static extensionId = "foxglove.ImageMode";
  #camera: ImageModeCamera;
  #cameraModel:
    | {
        model: ICameraModel;
        info: CameraInfo;
        geometry: ImageGeometry | undefined;
      }
    | undefined;
  /** The CameraInfo and geometry of the last model build, kept when the build fails */
  #cameraModelSource: { info: CameraInfo; geometry: ImageGeometry | undefined } | undefined;

  readonly #annotations: ImageAnnotations;

  protected imageRenderable: ImageRenderable | undefined;
  /** Image overlays drawn over `imageRenderable`, by topic */
  readonly #overlays = new Map<string, ImageRenderable>();
  #imageIsCompressedDepth = false;
  #removeImageTimeout: ReturnType<typeof setTimeout> | undefined;

  protected readonly messageHandler: MessageHandler;

  protected readonly supportedImageSchemas = ALL_SUPPORTED_IMAGE_SCHEMAS;

  #dragStartPanOffset = new THREE.Vector2();
  #dragStartMouseCoords = new THREE.Vector2();
  #hasModifiedView = false;

  public customCameraModels: CameraModelsMap;

  public constructor(renderer: Renderer) {
    super(ImageMode.extensionId, renderer);

    this.customCameraModels = renderer.customCameraModels;

    this.#camera = new ImageModeCamera();
    const canvasSize = renderer.input.canvasSize;

    const config = this.getImageModeSettings();

    this.#camera.setCanvasSize(canvasSize.width, canvasSize.height);
    this.#camera.setRotation(config.rotation);
    this.#camera.setFlipHorizontal(config.flipHorizontal);
    this.#camera.setFlipVertical(config.flipVertical);

    this.messageHandler = new MessageHandler(config, this.hud);
    this.messageHandler.addListener(this.#updateFromMessageState);

    renderer.settings.errors.on("update", this.#handleErrorChange);
    renderer.settings.errors.on("clear", this.#handleErrorChange);
    renderer.settings.errors.on("remove", this.#handleErrorChange);
    this.#annotations = new ImageAnnotations({
      initialScale: this.#camera.getEffectiveScale(),
      initialCanvasWidth: canvasSize.width,
      initialCanvasHeight: canvasSize.height,
      initialPixelRatio: renderer.getPixelRatio(),
      topics: () => renderer.topics ?? [],
      config: () => this.getImageModeSettings(),
      updateConfig: (updateHandler) => {
        renderer.updateConfig((draft) => {
          updateHandler(draft.imageMode);
        });
      },
      updateSettingsTree: () => {
        this.updateSettingsTree();
      },
      labelPool: renderer.labelPool,
      messageHandler: this.messageHandler,
      addSettingsError(path: Path, errorId: string, errorMessage: string) {
        renderer.settings.errors.add(path, errorId, errorMessage);
      },
      removeSettingsError(path: Path, errorId: string) {
        renderer.settings.errors.remove(path, errorId);
      },
    });
    this.add(this.#annotations);

    renderer.input.on("mousedown", (mouseDownCursorCoords) => {
      this.#camera.getPanOffset(this.#dragStartPanOffset);
      this.#dragStartMouseCoords.copy(mouseDownCursorCoords);

      renderer.input.trackDrag((mouseMoveCursorCoords) => {
        this.#camera.setPanOffset(
          mouseMoveCursorCoords
            .clone()
            .sub(this.#dragStartMouseCoords)
            .add(this.#dragStartPanOffset),
        );
        this.#hasModifiedView = true;
        this.dispatchEvent({ type: "hasModifiedViewChanged" });
        this.renderer.queueAnimationFrame();
      });
    });

    // Two-finger trackpad scroll pans; pinch (Ctrl+wheel) and mouse wheels zoom at the cursor.
    const isTrackpadPan = makeTrackpadScrollDetector();
    renderer.input.on("wheel", (cursorCoords, _worldSpaceCursorCoords, event) => {
      // Keep a pinch from zooming the page and a scroll from scrolling it
      event.preventDefault();
      if (isTrackpadPan(event)) {
        this.#camera.getPanOffset(tempPanOffset);
        this.#camera.setPanOffset(
          tempPanOffset.sub(tempWheelDelta.set(event.deltaX, event.deltaY)),
        );
      } else {
        this.#camera.updateZoomFromWheel(wheelZoomRatio(event), cursorCoords);
      }
      this.#updateAnnotationsScale();
      this.#hasModifiedView = true;
      this.dispatchEvent({ type: "hasModifiedViewChanged" });
      this.renderer.queueAnimationFrame();
    });

    // Two fingers pan with their midpoint and zoom around it
    renderer.input.on("pinch", (centerCoords, scale, delta) => {
      this.#camera.getPanOffset(tempPanOffset);
      this.#camera.setPanOffset(tempPanOffset.add(delta));
      this.#camera.updateZoomFromWheel(scale, centerCoords);
      this.#updateAnnotationsScale();
      this.#hasModifiedView = true;
      this.dispatchEvent({ type: "hasModifiedViewChanged" });
      this.renderer.queueAnimationFrame();
    });

    // Like photo viewers: double tap zooms in at the tap, or resets a zoomed or panned view
    renderer.input.on("doubletap", (cursorCoords) => {
      if (this.#hasModifiedView) {
        this.resetViewModifications();
      } else {
        this.#camera.updateZoomFromWheel(DOUBLE_TAP_ZOOM, cursorCoords);
        this.#updateAnnotationsScale();
        this.#hasModifiedView = true;
        this.dispatchEvent({ type: "hasModifiedViewChanged" });
      }
      this.renderer.queueAnimationFrame();
    });

    this.renderer.on("topicsChanged", this.#handleTopicsChanged);
    this.#handleTopicsChanged();
  }

  public hasModifiedView(): boolean {
    return this.#hasModifiedView;
  }

  public resetViewModifications(): void {
    this.#hasModifiedView = false;
    this.#camera.resetModifications();
    this.#updateAnnotationsScale();
    this.dispatchEvent({ type: "hasModifiedViewChanged" });
  }

  public override getSubscriptions(): readonly AnyRendererSubscription[] {
    const subscriptions: AnyRendererSubscription[] = [
      {
        type: "schema",
        schemaNames: ALL_SUPPORTED_CALIBRATION_SCHEMAS,
        subscription: {
          handler: this.messageHandler.handleCameraInfo,
          shouldSubscribe: this.#cameraInfoShouldSubscribe,
        },
      },
      {
        type: "schema",
        schemaNames: ROS_IMAGE_DATATYPES,
        subscription: {
          handler: this.messageHandler.handleRosRawImage,
          shouldSubscribe: this.imageShouldSubscribe,
          filterQueue: this.#filterMessageQueue.bind(this),
          latestOnly: this.#latestOnly,
        },
      },
      {
        type: "schema",
        schemaNames: ROS_COMPRESSED_IMAGE_DATATYPES,
        subscription: {
          handler: this.messageHandler.handleRosCompressedImage,
          shouldSubscribe: this.imageShouldSubscribe,
          filterQueue: this.#filterMessageQueue.bind(this),
          latestOnly: this.#latestOnly,
        },
      },
      {
        type: "schema",
        schemaNames: RAW_IMAGE_DATATYPES,
        subscription: {
          handler: this.messageHandler.handleRawImage,
          shouldSubscribe: this.imageShouldSubscribe,
          filterQueue: this.#filterMessageQueue.bind(this),
          latestOnly: this.#latestOnly,
        },
      },
      {
        type: "schema",
        schemaNames: COMPRESSED_IMAGE_DATATYPES,
        subscription: {
          handler: this.messageHandler.handleCompressedImage,
          shouldSubscribe: this.imageShouldSubscribe,
          filterQueue: this.#filterMessageQueue.bind(this),
          latestOnly: this.#latestOnly,
        },
      },
      {
        type: "schema",
        schemaNames: COMPRESSED_VIDEO_DATATYPES,
        subscription: {
          handler: this.messageHandler.handleCompressedVideo,
          shouldSubscribe: this.imageShouldSubscribe,
          filterQueue: this.#filterCompressedVideoMessageQueue.bind(this),
        },
      },
    ];
    return subscriptions.concat(this.#annotations.getSubscriptions());
  }

  // Matches #filterMessageQueue: without synchronization only the latest image is shown
  #latestOnly = (): boolean => !this.getImageModeSettings().synchronize;

  #filterMessageQueue<T>(msgs: MessageEvent<T>[]): MessageEvent<T>[] {
    // only take multiple images in if synchronization is enabled
    if (!this.getImageModeSettings().synchronize) {
      // One queue per schema: the image and its overlays may share it
      return onlyLastByTopicMessage(msgs);
    }
    return msgs;
  }

  /**
   * Compressed video filter: same shape as `#filterMessageQueue` but aware that HEVC P-frames
   * cannot be dropped without losing decodability. When synchronization is on we keep every
   * message (sync needs the full timeline); when it is off we delegate to
   * {@link filterCompressedVideoQueue}, which trims to the latest frame for non-HEVC topics and
   * to the active GOP for HEVC topics.
   */
  #filterCompressedVideoMessageQueue(
    msgs: MessageEvent<CompressedVideo>[],
  ): MessageEvent<CompressedVideo>[] {
    if (this.getImageModeSettings().synchronize) {
      return msgs;
    }
    return filterCompressedVideoQueue(msgs);
  }

  public override dispose(): void {
    this.renderer.settings.errors.off("update", this.#handleErrorChange);
    this.renderer.settings.errors.off("clear", this.#handleErrorChange);
    this.renderer.settings.errors.off("remove", this.#handleErrorChange);
    this.renderer.off("topicsChanged", this.#handleTopicsChanged);
    this.#annotations.dispose();
    this.#removeImageRenderable();
    super.dispose();
  }

  public override startFrame(
    currentTime: bigint,
    renderFrameId: AnyFrameId,
    fixedFrameId: AnyFrameId,
  ): void {
    // All setImage() calls for this frame have been made by the time startFrame() fires (they
    // happen inside #handleSubscriptionQueues(), which runs before startFrame()). Flushing here
    // means the full GOP batch is already in the queue, so skipRender correctly suppresses every
    // intermediate frame and only the last one triggers a GPU upload.
    this.imageRenderable?.flushPendingDecodes();
    for (const overlay of this.#overlays.values()) {
      overlay.flushPendingDecodes();
    }
    super.startFrame(currentTime, renderFrameId, fixedFrameId);
  }

  public override async settleVideoDecodes(): Promise<void> {
    await Promise.all(
      [this.imageRenderable, ...this.#overlays.values()].map(
        async (renderable) => await renderable?.settleVideoDecodes(),
      ),
    );
  }

  public override removeAllRenderables(options?: { keepVideo?: boolean }): void {
    // To avoid flickering while seeking or changing subscriptions, we avoid clearing the
    // ImageRenderable for a short timeout. When a new image message arrives, we cancel the timeout,
    // so the old image will continue displaying until the new one has been decoded.
    for (const renderable of [this.imageRenderable, ...this.#overlays.values()]) {
      if (options?.keepVideo === true) {
        renderable?.keepVideoThroughSeek();
      } else {
        renderable?.resetVideoForSeek();
      }
    }
    this.#removeImageTimeout ??= setTimeout(() => {
      this.#removeImageTimeout = undefined;
      this.#removeImageRenderable();
      this.renderer.queueAnimationFrame();
    }, REMOVE_IMAGE_TIMEOUT_MS);
    // fallback camera model shouldn't ever be stale so we don't need to clear it
    if (!this.#fallbackCameraModelActive()) {
      this.#clearCameraModel();
    }
    this.#annotations.removeAllRenderables();
    this.messageHandler.clear();
    super.removeAllRenderables();
  }

  #removeImageRenderable(): void {
    this.imageRenderable?.dispose();
    this.imageRenderable?.removeFromParent();
    this.imageRenderable = undefined;
    for (const topic of [...this.#overlays.keys()]) {
      this.#removeOverlay(topic);
    }
  }

  #removeOverlay(topic: string): void {
    const overlay = this.#overlays.get(topic);
    overlay?.dispose();
    overlay?.removeFromParent();
    this.#overlays.delete(topic);
  }

  /**
   * If no image topic is selected, automatically select the first available one from `renderer.topics`.
   * Also auto-select a new calibration topic to match the new image topic.
   */
  #handleTopicsChanged = () => {
    this.#annotations.handleTopicsChanged(this.renderer.topics);
    this.messageHandler.setAvailableOverlayTopics(
      filterMap(this.renderer.topics ?? [], (topic) =>
        topicIsConvertibleToSchema(topic, this.supportedImageSchemas) ? topic.name : undefined,
      ),
    );
    if (this.getImageModeSettings().imageTopic != undefined) {
      return;
    }

    const imageTopic = this.renderer.topics?.find((topic) =>
      topicIsConvertibleToSchema(topic, this.supportedImageSchemas),
    );

    this.hud.displayIfTrue(imageTopic == undefined, NO_IMAGE_TOPICS_HUD_ITEM);

    if (imageTopic) {
      this.setImageTopic(imageTopic, this.getImageModeSettings(), { isAutomatic: true });
    }
  };

  /** Sets specified image topic on the config and picks its calibration topic (see
   *  `nextCalibrationTopic`) given the config before the change. Does not check that image topic is
   *  different.
   **/
  protected setImageTopic(
    imageTopic: Topic,
    prev: Pick<ImageModeConfig, "imageTopic" | "calibrationTopic">,
    options?: { isAutomatic?: boolean },
  ): void {
    const topics = this.renderer.topics ?? [];
    const calibrationTopic = nextCalibrationTopic({
      imageTopic: imageTopic.name,
      prevImageTopic: prev.imageTopic,
      prevCalibrationTopic: prev.calibrationTopic,
      calibrationTopics: filterMap(topics, (topic) =>
        topicIsConvertibleToSchema(topic, ALL_SUPPORTED_CALIBRATION_SCHEMAS)
          ? topic.name
          : undefined,
      ),
      imageTopics: filterMap(topics, (topic) =>
        topicIsConvertibleToSchema(topic, this.supportedImageSchemas) ? topic.name : undefined,
      ),
    });
    // don't want renderables shared across topics to ensure clean state for new topic
    this.#removeImageRenderable();

    this.renderer.updateConfig((draft) => {
      draft.imageMode.imageTopic = imageTopic.name;
      if (draft.imageMode.calibrationTopic !== calibrationTopic) {
        this.#clearCameraModel();
      }
      draft.imageMode.calibrationTopic = calibrationTopic;
    }, options);
    // The handler drops its image and camera info when it sees the topics change. Tell it now,
    // before messages on the new topics arrive, or the next setting change drops them.
    this.messageHandler.setConfig(this.getImageModeSettings());
    if (calibrationTopic != undefined) {
      this.renderer.disableImageOnlySubscriptionMode();
    } else {
      this.renderer.enableImageOnlySubscriptionMode();
    }
  }

  public override settingsNodes(): SettingsTreeEntry[] {
    const handler = this.handleSettingsAction;

    const settings = this.getImageModeSettings();

    const { imageTopic: imageTopicName, calibrationTopic } = settings;

    const imageTopics = filterMap(this.renderer.topics ?? [], (topic) => {
      if (!topicIsConvertibleToSchema(topic, this.supportedImageSchemas)) {
        return;
      }
      return { label: topic.name, value: topic.name };
    });

    const calibrationTopics: { label: string; value: string | undefined }[] = filterMap(
      this.renderer.topics ?? [],
      (topic) => {
        if (!topicIsConvertibleToSchema(topic, ALL_SUPPORTED_CALIBRATION_SCHEMAS)) {
          return;
        }
        return { label: topic.name, value: topic.name };
      },
    );

    // Sort calibration topics with prefixes matching the image topic to the top.
    if (imageTopicName) {
      sortPrefixMatchesToFront(calibrationTopics, imageTopicName, (option) => option.label);
    }

    // add unselected camera calibration option
    calibrationTopics.unshift({ label: "None", value: undefined });

    const imageTopicExists =
      !imageTopicName || imageTopics.some((topic) => topic.value === imageTopicName);
    this.renderer.settings.errors.errorIfFalse(
      imageTopicExists,
      IMAGE_TOPIC_PATH,
      IMAGE_TOPIC_UNAVAILABLE,
      `${imageTopicName} is not available`,
    );

    const calibrationTopicExists = !(
      calibrationTopic && !calibrationTopics.some((topic) => topic.value === calibrationTopic)
    );

    this.renderer.settings.errors.errorIfFalse(
      calibrationTopicExists,
      CALIBRATION_TOPIC_PATH,
      CALIBRATION_TOPIC_UNAVAILABLE,
      `${calibrationTopic} is not available`,
    );

    const bothTopicsDoNotExist = !imageTopicExists && !calibrationTopicExists;
    this.hud.displayIfTrue(bothTopicsDoNotExist, {
      id: BOTH_TOPICS_DO_NOT_EXIST_HUD_ITEM_ID,
      displayType: "empty",
      group: "IMAGE_MODE",
      getMessage: () => t3D("imageAndCalibrationDNE"),
    });

    this.hud.displayIfTrue(!imageTopicExists && calibrationTopic == undefined, {
      id: IMAGE_TOPIC_DOES_NOT_EXIST_HUD_ITEM_ID,
      displayType: "empty",
      group: "IMAGE_MODE",
      getMessage: () => t3D("imageTopicDNE"),
    });

    this.hud.displayIfTrue(imageTopicExists && !calibrationTopicExists, {
      id: CALIBRATION_TOPIC_DOES_NOT_EXIST_HUD_ITEM_ID,
      displayType: "empty",
      group: "IMAGE_MODE",
      getMessage: () => t3D("calibrationTopicDNE"),
    });

    const imageTopicError = this.renderer.settings.errors.errors.errorAtPath(IMAGE_TOPIC_PATH);
    const calibrationTopicError =
      this.renderer.settings.errors.errors.errorAtPath(CALIBRATION_TOPIC_PATH);

    const imageTopic =
      imageTopicName != undefined ? this.renderer.topicsByName?.get(imageTopicName) : undefined;
    const isRawImageTopic =
      imageTopic != undefined &&
      topicIsConvertibleToSchema(imageTopic, SUPPORTED_RAW_IMAGE_SCHEMAS);

    return [
      {
        path: ["imageMode"],
        node: {
          ...imageModeSettingsNode(settings as ConfigWithDefaults, {
            imageTopics,
            calibrationTopics,
            errors: { imageTopic: imageTopicError, calibrationTopic: calibrationTopicError },
            // color settings only apply to raw images (compressedDepth decodes to raw depth)
            showColorMode: isRawImageTopic || this.#imageIsCompressedDepth,
          }),
          handler,
        },
      },
      ...this.#annotations.settingsNodes(),
      ...this.#overlaySettingsNodes(imageTopics, imageTopicName),
    ];
  }

  #overlaySettingsNodes(
    imageTopics: { value: string }[],
    imageTopicName: string | undefined,
  ): SettingsTreeEntry[] {
    const { imageMode } = this.renderer.config;
    const entries: SettingsTreeEntry[] = [
      { path: ["imageOverlays"], node: imageOverlaysRootNode() },
    ];
    for (const { value: topic } of imageTopics) {
      if (topic === imageTopicName) {
        continue;
      }
      const path = ["imageOverlays", topic];
      const topicInfo = this.renderer.topicsByName?.get(topic);
      entries.push({
        path,
        node: {
          ...imageOverlayNode(topic, findImageOverlay(imageMode, topic), {
            showColorMode:
              topicInfo != undefined &&
              topicIsConvertibleToSchema(topicInfo, SUPPORTED_RAW_IMAGE_SCHEMAS),
            error: this.renderer.settings.errors.errors.errorAtPath(path),
          }),
          handler: this.handleSettingsAction,
        },
      });
    }
    return entries;
  }

  #overlaySettings(topic: string, order: number): ImageRenderableSettings {
    const settings = findImageOverlay(this.renderer.config.imageMode, topic);
    const style = { ...DEFAULT_IMAGE_OVERLAY_STYLE, ...settings };
    return {
      ...IMAGE_RENDERABLE_DEFAULT_SETTINGS,
      // Decode options; the style goes under `overlay`
      colorMode: settings?.colorMode ?? "gradient",
      gradient: [...(settings?.gradient ?? DEFAULT_IMAGE_CONFIG.gradient)],
      colorMap: settings?.colorMap ?? DEFAULT_IMAGE_CONFIG.colorMap,
      minValue: settings?.minValue,
      maxValue: settings?.maxValue,
      planarProjectionFactor: 1,
      overlay: {
        opacity: style.opacity,
        blendMode: style.blendMode,
        pixelAlphaMode: style.pixelAlphaMode,
        rotation: style.rotation,
        flipHorizontal: style.flipHorizontal,
        flipVertical: style.flipVertical,
        order,
      },
    };
  }

  #handleOverlaySettingsAction(path: readonly string[], value: unknown): void {
    const [, topic, field] = path;
    if (topic == undefined || field == undefined) {
      return;
    }
    this.renderer.updateConfig((draft) => {
      const overlays = (draft.imageMode.overlayTopics ??= []);
      let settings = overlays.find((overlay) => overlay.topic === topic);
      if (!settings) {
        // Drawn over the ones added before
        const order = Math.max(-1, ...overlays.map((overlay, index) => overlay.order ?? index)) + 1;
        settings = { id: topic, topic, order };
        overlays.push(settings);
      }
      _.set(settings, field, value);
    });
    const config = this.getImageModeSettings();
    this.messageHandler.setConfig(config);
    if (findImageOverlay(config, topic)?.visible !== true) {
      this.#removeOverlay(topic);
      this.renderer.settings.errors.remove(["imageOverlays", topic], MISSING_SYNCHRONIZED_OVERLAY);
    }
    const overlay = this.#overlays.get(topic);
    if (overlay) {
      overlay.setSettings(this.#overlaySettings(topic, overlay.userData.settings.overlay!.order));
      overlay.update();
    }
    this.renderer.queueAnimationFrame();
    this.updateSettingsTree();
  }

  public override handleSettingsAction = (action: SettingsTreeAction): void => {
    if (action.action !== "update" || action.payload.path.length === 0) {
      return;
    }

    const path = action.payload.path;
    const category = path[0]!;
    const value = action.payload.value;

    if (category === "imageOverlays") {
      this.#handleOverlaySettingsAction(path, value);
      return;
    }
    if (category !== "imageMode") {
      return;
    }

    const prevImageModeConfig = this.getImageModeSettings();
    if (path[1] === "imageGeometry") {
      const topic = prevImageModeConfig.imageTopic;
      if (topic != undefined) {
        this.saveSetting(["imageMode", "imageGeometry", topic], value);
      }
    } else {
      this.saveSetting(path, value);
    }
    const config = this.getImageModeSettings();

    const calibrationTopicChanged =
      config.calibrationTopic !== prevImageModeConfig.calibrationTopic;
    if (calibrationTopicChanged) {
      const changingToUnselectedCalibration = config.calibrationTopic == undefined;
      if (changingToUnselectedCalibration) {
        this.renderer.enableImageOnlySubscriptionMode();
        if (this.imageRenderable) {
          this.#updateFallbackCameraModel(this.imageRenderable);
        }
      }

      const changingFromUnselectedCalibration = prevImageModeConfig.calibrationTopic == undefined;
      if (changingFromUnselectedCalibration) {
        this.renderer.disableImageOnlySubscriptionMode();
      }
    }

    const imageTopicChanged = config.imageTopic !== prevImageModeConfig.imageTopic;
    if (imageTopicChanged && config.imageTopic != undefined) {
      const imageTopic = this.renderer.topics?.find((topic) => topic.name === config.imageTopic);
      if (imageTopic) {
        this.setImageTopic(imageTopic, prevImageModeConfig);
      }
    }
    this.#syncCameraModelGeometry();

    if (config.rotation !== prevImageModeConfig.rotation) {
      this.#camera.setRotation(config.rotation);
    }
    if (config.flipHorizontal !== prevImageModeConfig.flipHorizontal) {
      this.#camera.setFlipHorizontal(config.flipHorizontal);
    }
    if (config.flipVertical !== prevImageModeConfig.flipVertical) {
      this.#camera.setFlipVertical(config.flipVertical);
    }
    this.imageRenderable?.setSettings({
      ...this.imageRenderable.userData.settings,
      colorMode: config.colorMode,
      flatColor: config.flatColor,
      gradient: config.gradient as [string, string],
      colorMap: config.colorMap,
      explicitAlpha: config.explicitAlpha,
      minValue: config.minValue,
      maxValue: config.maxValue,
      brightness: config.brightness,
      contrast: config.contrast,
    });
    if (config.synchronize !== prevImageModeConfig.synchronize) {
      this.hud.removeGroup(IMAGE_MODE_HUD_GROUP_ID);
      this.#removeImageRenderable();
      if (config.synchronize) {
        this.#annotations.removeAllRenderables();
      }
    }
    // Not `config`: setImageTopic may have picked another calibration topic since it was read
    this.messageHandler.setConfig(this.getImageModeSettings());

    this.#updateViewAndRenderables();

    // Update the settings sidebar
    this.updateSettingsTree();
  };

  public override getDropEffectForPath = (
    path: DraggedMessagePath,
  ): "add" | "replace" | undefined => {
    if (!path.isTopic || path.rootSchemaName == undefined) {
      return undefined;
    }
    if (this.supportedImageSchemas.has(path.rootSchemaName)) {
      return "replace";
    } else if (this.#annotations.supportedAnnotationSchemas.has(path.rootSchemaName)) {
      return "add";
    }
    return undefined;
  };

  public override handleDropPath = (path: DraggedMessagePath): void => {
    if (!path.isTopic || path.rootSchemaName == undefined) {
      return;
    }
    if (this.supportedImageSchemas.has(path.rootSchemaName)) {
      // As the image topic picker does: also picks the topic's calibration and resets the image
      this.handleSettingsAction({
        action: "update",
        payload: { path: ["imageMode", "imageTopic"], input: "select", value: path.topicName },
      });
    } else if (this.#annotations.supportedAnnotationSchemas.has(path.rootSchemaName)) {
      this.#annotations.showTopic(path.topicName);
      this.updateSettingsTree();
    }
  };

  #cameraInfoShouldSubscribe = (topic: string): boolean => {
    return this.getImageModeSettings().calibrationTopic === topic;
  };

  protected imageShouldSubscribe = (topic: string): boolean => {
    const { imageMode } = this.renderer.config;
    return imageMode.imageTopic === topic || findImageOverlay(imageMode, topic)?.visible === true;
  };

  #updateFromMessageState = (
    newState: MessageRenderState,
    oldState: MessageRenderState | undefined,
  ): void => {
    if (newState.missingAnnotationTopics || newState.waitingForImage === true) {
      this.#removeImageRenderable();
    }
    if (newState.image != undefined && newState.image.message !== oldState?.image?.message) {
      this.#handleImageChange(newState.image, newState.image.message);
    }
    for (const [topic, messageEvent] of newState.overlaysByTopic ?? []) {
      this.#handleOverlayChange(topic, messageEvent.message);
      this.renderer.settings.errors.remove(["imageOverlays", topic], MISSING_SYNCHRONIZED_OVERLAY);
    }
    for (const topic of newState.missingOverlayTopics ?? []) {
      this.renderer.settings.errors.add(
        ["imageOverlays", topic],
        MISSING_SYNCHRONIZED_OVERLAY,
        "Waiting for an overlay message with a timestamp matching the image. Turn off “Sync annotations” to draw the latest overlay.",
      );
    }
    if (newState.cameraInfo != undefined && newState.cameraInfo !== oldState?.cameraInfo) {
      this.#handleCameraInfoChange(newState.cameraInfo);
    }
  };

  /** Processes camera info messages and updates state */
  #handleCameraInfoChange = (cameraInfo: CameraInfo): void => {
    this.#updateCameraModel(cameraInfo);
    this.#updateViewAndRenderables();
  };

  #handleImageChange = (messageEvent: PartialMessageEvent<AnyImage>, image: AnyImage): void => {
    const topic = messageEvent.topic;
    const receiveTime = toNanoSec(messageEvent.receiveTime);
    const frameId = "header" in image ? image.header.frame_id : image.frame_id;

    if (this.#removeImageTimeout != undefined) {
      clearTimeout(this.#removeImageTimeout);
      this.#removeImageTimeout = undefined;
    }
    // The image topic can change without a settings action (a dropped topic)
    this.#syncCameraModelGeometry();

    const renderable = this.#getImageRenderable(topic, receiveTime, image, frameId);

    const isCompressedDepth = "format" in image && isCompressedDepthFormat(image.format);
    if (isCompressedDepth !== this.#imageIsCompressedDepth) {
      this.#imageIsCompressedDepth = isCompressedDepth;
      this.updateSettingsTree();
    }

    if (this.#cameraModel) {
      renderable.userData.cameraInfo = this.#cameraModel.info;
      renderable.setCameraModel(this.#cameraModel.model);
    }

    renderable.userData.receiveTime = receiveTime;
    renderable.setImage(image, /*resizeWidth=*/ undefined, () => {
      if (this.#fallbackCameraModelActive()) {
        this.#updateFallbackCameraModel(renderable);
        this.#updateViewAndRenderables();
      }
    });
  };

  #handleOverlayChange(topic: string, image: AnyImage): void {
    let overlay = this.#overlays.get(topic);
    if (overlay?.userData.image === image) {
      return;
    }
    if (!overlay) {
      const { overlayTopics = [] } = this.renderer.config.imageMode;
      const index = overlayTopics.findIndex((candidate) => candidate.topic === topic);
      const order = overlayTopics[index]?.order ?? index;
      overlay = this.initRenderable(topic, {
        receiveTime: 0n,
        messageTime: 0n,
        firstMessageTime: undefined,
        frameId: "",
        pose: makePose(),
        settingsPath: ["imageOverlays", topic],
        topic,
        settings: this.#overlaySettings(topic, order),
        cameraInfo: undefined,
        cameraModel: undefined,
        image: undefined,
        texture: undefined,
        material: undefined,
        geometry: undefined,
        mesh: undefined,
      });
      overlay.setRenderBehindScene();
      overlay.visible = true;
      this.add(overlay);
      this.#overlays.set(topic, overlay);
    }
    if (this.#cameraModel) {
      overlay.userData.cameraInfo = this.#cameraModel.info;
      overlay.setCameraModel(this.#cameraModel.model);
    }
    overlay.setImage(image);
  }

  /** Creates a fallback camera model based off of the renderable with a decoded image and updates the camera.
   * Will no-op if there is not a decodedImage on the renderable.
   * Be sure to call `#updateViewAndRenderables` after calling this method to update the camera and renderable.
   */
  #updateFallbackCameraModel(renderable: ImageRenderable) {
    const decodedImage = renderable.getDecodedImage();
    const lastImageMessage = renderable.userData.image;
    // if we've already received an image, use it to create a fallback camera model
    // otherwise we would need to wait for the next image
    if (decodedImage && lastImageMessage) {
      const frameId = getFrameIdFromImage(lastImageMessage);
      const { width, height } = decodedImage;
      const cameraInfo = createFallbackCameraInfoForImage({
        frameId,
        height,
        width,
        focalLength: DEFAULT_FOCAL_LENGTH,
      });
      this.#updateCameraModel(cameraInfo);
    }
  }

  /** Rebuilds the camera model from the last CameraInfo when the selected geometry differs */
  #syncCameraModelGeometry(): void {
    const source = this.#cameraModelSource;
    if (source && source.geometry !== this.#imageGeometry()) {
      this.#handleCameraInfoChange(source.info);
    }
  }

  /** The selected image topic's geometry; absent means raw */
  #imageGeometry(): ImageGeometry | undefined {
    const { imageTopic, imageGeometry } = this.renderer.config.imageMode;
    return imageTopic != undefined ? imageGeometry?.[imageTopic] : undefined;
  }

  #fallbackCameraModelActive = (): boolean => {
    // Don't use #getImageModeSettings here for performance reasons
    return this.renderer.config.imageMode.calibrationTopic == undefined;
  };

  #clearCameraModel = (): void => {
    this.#cameraModel = undefined;
    this.#cameraModelSource = undefined;
    this.#camera.updateCamera(undefined);
    this.#camera.updateProjectionMatrix();
  };

  #getImageRenderable(
    topicName: string,
    receiveTime: bigint,
    image: AnyImage | undefined,
    frameId: string,
  ): ImageRenderable {
    let renderable = this.imageRenderable;
    if (renderable) {
      return renderable;
    }
    const config = this.getImageModeSettings();

    const userSettings: ImageRenderableSettings = {
      ...IMAGE_RENDERABLE_DEFAULT_SETTINGS,
      colorMode: config.colorMode,
      gradient: config.gradient as [string, string],
      colorMap: config.colorMap,
      minValue: config.minValue,
      maxValue: config.maxValue,
      // planarProjectionFactor must be 1 to avoid imprecise projection due to small number of grid subdivisions
      planarProjectionFactor: 1,
    };
    const messageTime = image
      ? toNanoSec("header" in image ? image.header.stamp : image.timestamp)
      : 0n;
    renderable = this.initRenderable(topicName, {
      receiveTime,
      messageTime,
      firstMessageTime: messageTime,
      frameId: this.renderer.normalizeFrameId(frameId),
      pose: makePose(),
      settingsPath: IMAGE_TOPIC_PATH,
      topic: topicName,
      settings: userSettings,
      cameraInfo: undefined,
      cameraModel: undefined,
      image,
      texture: undefined,
      material: undefined,
      geometry: undefined,
      mesh: undefined,
    });

    this.add(renderable);
    this.imageRenderable = renderable;
    renderable.setRenderBehindScene();
    renderable.visible = true;
    return renderable;
  }

  protected initRenderable(topicName: string, userData: ImageUserData): ImageRenderable {
    return new ImageRenderable(topicName, this.renderer, userData);
  }

  /** Gets frame from active info or image message if info does not have one*/
  #getCurrentFrameId(): string | undefined {
    const { imageMode } = this.renderer.config;
    const { calibrationTopic, imageTopic } = imageMode;

    if (calibrationTopic == undefined && imageTopic == undefined) {
      return undefined;
    }

    const selectedCameraInfo = this.#cameraModel?.info;
    const selectedImage = this.imageRenderable?.userData.image;

    const cameraInfoFrameId = selectedCameraInfo?.header.frame_id;

    const imageFrameId = selectedImage && getFrameIdFromImage(selectedImage);

    if (imageFrameId != undefined) {
      if (imageFrameId !== cameraInfoFrameId) {
        this.renderer.settings.errors.add(
          IMAGE_TOPIC_PATH,
          IMAGE_TOPIC_DIFFERENT_FRAME,
          `Image topic's frame id (${imageFrameId}) does not match camera info's frame id (${cameraInfoFrameId})`,
        );
      } else {
        this.renderer.settings.errors.remove(IMAGE_TOPIC_PATH, IMAGE_TOPIC_DIFFERENT_FRAME);
      }
    }

    return cameraInfoFrameId ?? imageFrameId;
  }

  protected getImageModeSettings(): Immutable<ConfigWithDefaults> {
    const config = { ...this.renderer.config.imageMode };

    const colorMode =
      config.colorMode === "rgba-fields"
        ? DEFAULT_IMAGE_CONFIG.colorMode
        : (config.colorMode ?? DEFAULT_IMAGE_CONFIG.colorMode);

    // Ensures that no required fields are left undefined
    // rightmost values are applied last and have the most precedence
    return _.merge({}, DEFAULT_IMAGE_CONFIG, { colorMode }, config);
  }

  /**
   * Updates renderable, frame, and camera to be in sync with current camera model
   */
  #updateViewAndRenderables(): void {
    const cameraInfo = this.#cameraModel?.info;
    if (!this.#fallbackCameraModelActive() && !cameraInfo) {
      this.renderer.settings.errors.add(
        CALIBRATION_TOPIC_PATH,
        MISSING_CAMERA_INFO,
        "Missing camera info for topic",
      );
      return;
    } else {
      this.renderer.settings.errors.remove(CALIBRATION_TOPIC_PATH, MISSING_CAMERA_INFO);
    }

    // set the render frame id to the camera info's frame id
    this.renderer.setFollowFrameId(this.#getCurrentFrameId());
    if (this.#cameraModel?.model) {
      this.#camera.updateCamera(this.#cameraModel.model);
      this.#updateAnnotationsScale();
      for (const renderable of [this.imageRenderable, ...this.#overlays.values()]) {
        if (renderable) {
          renderable.userData.cameraInfo = this.#cameraModel.info;
          renderable.setCameraModel(this.#cameraModel.model);
          renderable.update();
        }
      }
    }
  }

  /**
   * update this.cameraModel with a new model if the camera info has changed
   */
  #updateCameraModel(newCameraInfo: CameraInfo) {
    // If the camera info has not changed, we don't need to make a new model and can return the existing one
    const currentCameraInfo = this.#cameraModel?.info;
    const dataEqual = cameraInfosEqual(currentCameraInfo, newCameraInfo);
    const geometry = this.#imageGeometry();

    if (dataEqual && currentCameraInfo != undefined && this.#cameraModel?.geometry === geometry) {
      return;
    }

    this.#cameraModelSource = { info: newCameraInfo, geometry };
    const model = this.#getCameraModel(newCameraInfo, geometry);

    if (model) {
      this.#cameraModel = {
        model,
        info: newCameraInfo,
        geometry,
      };
      this.#annotations.updateCameraModel(model);
    }
  }

  /**
   * Returns ICameraModel for given CameraInfo
   * This function will set a topic error on the image topic if the camera model creation fails.
   * @param cameraInfo - CameraInfo to create model from
   */
  #getCameraModel(
    cameraInfo: CameraInfo,
    geometry: ImageGeometry | undefined,
  ): ICameraModel | undefined {
    let model = undefined;
    try {
      model = selectCameraModel(cameraInfo, this.customCameraModels, geometry);
      this.renderer.settings.errors.remove(CALIBRATION_TOPIC_PATH, CAMERA_MODEL);
    } catch (errUnk) {
      this.#cameraModel = undefined;
      const err = toError(errUnk);
      this.renderer.settings.errors.add(CALIBRATION_TOPIC_PATH, CAMERA_MODEL, err.message);
    }
    return model;
  }

  public getActiveCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.#camera;
  }

  public handleResize(width: number, height: number, _pixelRatio: number): void {
    this.#camera.setCanvasSize(width, height);
    this.#updateAnnotationsScale();
  }

  #updateAnnotationsScale(): void {
    this.#annotations.updateScale(
      this.#camera.getEffectiveScale(),
      this.renderer.input.canvasSize.width,
      this.renderer.input.canvasSize.height,
      this.renderer.getPixelRatio(),
    );
  }

  public setCameraState(): void {
    this.#updateViewAndRenderables();
  }

  public commitPendingCameraState(): void {
    // The image camera is not saved per move
  }

  public getCameraDistance(): undefined {
    return undefined;
  }

  public getCameraState(): undefined {
    return undefined;
  }

  #handleErrorChange = (): void => {
    this.updateSettingsTree();
  };

  /** The shown image as a PNG in the panel's orientation, with its file name. */
  #exportImage(): { png: Promise<Blob>; fileName: string } | undefined {
    const image = this.imageRenderable?.getDecodedImage();
    const { topic, image: imageMessage } = this.imageRenderable?.userData ?? {};
    if (!image || !imageMessage || topic == undefined) {
      return undefined;
    }
    const stamp = "header" in imageMessage ? imageMessage.header.stamp : imageMessage.timestamp;
    return {
      png: orientedImageToPng(image, this.getImageModeSettings()),
      fileName: imageFileName(topic, stamp),
    };
  }

  #reportExportError = (error: unknown): void => {
    log.error(error);
    this.renderer.displayTemporaryError?.(String(error));
  };

  #downloadImage = (): void => {
    const exported = this.#exportImage();
    if (!exported) {
      return;
    }
    const { onDownloadImage } = this.renderer.testOptions;
    const done = onDownloadImage
      ? exported.png.then((blob) => {
          onDownloadImage(blob, exported.fileName);
        })
      : downloadPng(exported.png, exported.fileName);
    done.catch(this.#reportExportError);
  };

  #copyImage = (): void => {
    const exported = this.#exportImage();
    if (exported) {
      copyPng(exported.png).catch(this.#reportExportError);
    }
  };

  /** Topic and size of the shown image; undefined for error images and placeholders */
  public shownImage(): Omit<ImagePixel, "x" | "y"> | undefined {
    const renderable = this.imageRenderable;
    const image = renderable?.getDecodedImage();
    return image && renderable?.decodedImageTime != undefined
      ? { topic: renderable.userData.topic, width: image.width, height: image.height }
      : undefined;
  }

  /** The image pixel drawn at a canvas position in CSS pixels, or undefined beside the image */
  public pixelAt(cursorCoords: { x: number; y: number }): ImagePixel | undefined {
    const image = this.shownImage();
    const mesh = this.imageRenderable?.userData.mesh;
    if (!image || !mesh) {
      return undefined;
    }
    const { width, height } = this.renderer.input.canvasSize;
    tempNdc.set((cursorCoords.x / width) * 2 - 1, 1 - (cursorCoords.y / height) * 2);
    tempRaycaster.setFromCamera(tempNdc, this.#camera);
    tempRaycaster.layers.mask = mesh.layers.mask; // a selected image is on a layer of its own
    // The mesh's uv is what the shader samples, so this holds for any lens, rotation or flip
    const uv = tempRaycaster.intersectObject(mesh, false)[0]?.uv;
    return (
      uv && {
        ...image,
        x: _.clamp(Math.floor(uv.x * image.width), 0, image.width - 1),
        y: _.clamp(Math.floor(uv.y * image.height), 0, image.height - 1),
      }
    );
  }

  public readPixel(pixel: ImagePixel): PixelValue | undefined {
    return this.imageRenderable?.readPixel(pixel.x, pixel.y);
  }

  /** Where a pixel's center is drawn on the canvas and how large the pixel is, in CSS pixels */
  public pixelOnCanvas(pixel: ImagePixel): { x: number; y: number; size: number } | undefined {
    const mesh = this.imageRenderable?.userData.mesh;
    const model = this.#cameraModel?.model;
    if (!mesh || !model) {
      return undefined;
    }
    projectPixel(
      tempPoint,
      {
        x: ((pixel.x + 0.5) / pixel.width) * model.width,
        y: ((pixel.y + 0.5) / pixel.height) * model.height,
      },
      model,
      { distance: 1, planarProjectionFactor: 1 },
    );
    tempPoint.z -= IMAGE_DEPTH_OFFSET;
    mesh.localToWorld(tempPoint).project(this.#camera);
    const { width, height } = this.renderer.input.canvasSize;
    return {
      x: ((tempPoint.x + 1) / 2) * width,
      y: ((1 - tempPoint.y) / 2) * height,
      size: (this.#camera.getEffectiveScale() * model.width) / pixel.width,
    };
  }

  public override getMenuItems(): PanelMenuItem[] {
    const disabled = this.imageRenderable?.getDecodedImage() == undefined;
    return [
      { button: IMAGE_BUTTONS.copyImage, onClick: this.#copyImage, disabled },
      { button: IMAGE_BUTTONS.download, onClick: this.#downloadImage, disabled },
    ];
  }

  public setCustomCameraModels(newCameraModels: CameraModelsMap): void {
    this.customCameraModels = newCameraModels;
  }
}

const createFallbackCameraInfoForImage = (options: {
  // should be over ~50 for a fallback at least, otherwise warping can occur in the center
  focalLength: number;
  frameId: string;
  width: number;
  height: number;
}): CameraInfo => {
  const { width, height, focalLength, frameId } = options;
  const cx = width / 2;
  const cy = height / 2;
  const fx = focalLength;
  const fy = focalLength;
  const cameraInfo = normalizeCameraInfo({
    header: { seq: 0, stamp: { sec: 0, nsec: 0 }, frame_id: frameId },
    height,
    width,
    distortion_model: "",
    R: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    D: [],
    // prettier-ignore
    K: [fx, 0, cx, 0, fy, cy, 0, 0, 1],
    // prettier-ignore
    P: [fx, 0, cx, 0, 0, fy, cy, 0, 0, 0, 1, 0],
  });
  return cameraInfo;
};
