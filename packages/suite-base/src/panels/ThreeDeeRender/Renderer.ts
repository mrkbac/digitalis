// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time, toNanoSec } from "@foxglove/rostime";
import type { FrameTransform, FrameTransforms, SceneUpdate } from "@foxglove/schemas";
import EventEmitter from "eventemitter3";
import { quat, vec3 } from "gl-matrix";
import i18next from "i18next";
import { produce } from "immer";
import * as _ from "lodash-es";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import * as THREE from "three/webgpu";
import { DeepPartial, assert } from "ts-essentials";

import { CameraModelsMap } from "@digitalis/den/image/types";
import Logger from "@digitalis/log";
import {
  Immutable,
  MessageEvent,
  ParameterValue,
  SettingsIcon,
  SettingsTreeAction,
  SettingsTreeNodeActionItem,
  Topic,
  VariableValue,
} from "@digitalis/suite";
import {
  Asset,
  BuiltinPanelExtensionContext,
  DraggedMessagePath,
  MessagePathDropStatus,
} from "@digitalis/suite-base/components/PanelExtensionAdapter";
import type { PanelMenuItem } from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import {
  HUDItemManager,
  HUDItem,
} from "@digitalis/suite-base/panels/ThreeDeeRender/HUDItemManager";
import { LayerErrors, Path } from "@digitalis/suite-base/panels/ThreeDeeRender/LayerErrors";
import {
  DEFAULT_DIRECTIONAL_LIGHT_INTENSITY,
  DEFAULT_HEMISPHERE_LIGHT_INTENSITY,
  DEFAULT_IGNORE_COLLADA_UP_AXIS,
} from "@digitalis/suite-base/panels/ThreeDeeRender/defaults";
import { ICameraHandler } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ICameraHandler";
import type { DocumentedNodes } from "@digitalis/suite-base/panels/shared/documentedSettings";
import { showHideAllValue } from "@digitalis/suite-base/panels/shared/topicList";
import {
  addDrawStatsSource,
  type DrawStatsSource,
} from "@digitalis/suite-base/util/panelDrawStats";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";
import { duration, palette, fontMonospace } from "@digitalis/theme";

import { DynamicBufferGeometry } from "./DynamicBufferGeometry";
import {
  InstancedLineMaterial,
  RendererConfig,
  RendererEvents,
  RendererSubscription,
} from "./IRenderer";
import { Input } from "./Input";
import { ModelCache, type UpAxes } from "./ModelCache";
import { MotionResolution } from "./MotionResolution";
import { PickableLabelPool } from "./PickableLabelPool";
import { PickedRenderable, PickResult, Picker } from "./Picker";
import type { Renderable } from "./Renderable";
import { SceneExtension } from "./SceneExtension";
import { SCENE_EXTENSIONS } from "./SceneExtensionConfig";
import { ScreenOverlay } from "./ScreenOverlay";
import { SettingsManager, SettingsTreeEntry } from "./SettingsManager";
import { SharedGeometry } from "./SharedGeometry";
import type { SharedMap } from "./SharedMap";
import { TimestampSynchronizer } from "./TimestampSynchronizer";
import { CameraState } from "./camera";
import { cameraOnTheWay } from "./cameraGlide";
import { DARK_OUTLINE, LIGHT_OUTLINE, stringToRgb } from "./color";
import { HOVER_OUTDATED_MS, HOVER_PICK_THROTTLE_MS } from "./constants";
import { FRAME_TRANSFORMS_DATATYPES, FRAME_TRANSFORM_DATATYPES } from "./foxglove";
import { getGpuDevice, onGpuDeviceLost } from "./gpuDevice";
import { LAYER_DEFAULT, LAYER_PICK_ONLY, LAYER_SELECTED } from "./layers";
import {
  normalizeFrameTransform,
  normalizeFrameTransforms,
  normalizeTFMessage,
  normalizeTransformStamped,
} from "./normalizeMessages";
import { PlacementRecording, recordPlacement } from "./placement";
import { CameraStateSettings } from "./renderables/CameraStateSettings";
import type { FrameAxes } from "./renderables/FrameAxes";
import { ImageMode } from "./renderables/ImageMode/ImageMode";
import { MeasurementTool } from "./renderables/MeasurementTool";
import { PublishClickTool } from "./renderables/PublishClickTool";
import { SceneSettings } from "./renderables/SceneSettings";
import { Urdfs } from "./renderables/Urdfs";
import { MarkerPool } from "./renderables/markers/MarkerPool";
import { MAX_POINT_SETS, PointRaster } from "./renderables/pointClouds/PointRaster";
import { isDecayHistoryIngest } from "./renderables/pointExtensionUtils";
import {
  Header,
  MarkerArray,
  Quaternion,
  TFMessage,
  TF_DATATYPES,
  TRANSFORM_STAMPED_DATATYPES,
  TransformStamped,
  Vector3,
} from "./ros";
import { SelectEntry } from "./settings";
import {
  buildTopicQuickFilters,
  customLayersRootNode,
  defaultIsStaticTransformTopic,
  topicsRootNode,
} from "./settingsNodes/global";
import { topicIsConvertibleToSchema } from "./topicIsConvertibleToSchema";
import {
  AddTransformResult,
  CoordinateFrame,
  isAddedTransform,
  TransformTree,
  Transform,
} from "./transforms";
import { InterfaceMode } from "./types";

const log = Logger.getLogger(__filename);

/** Menu item entry and callback for the "Custom Layers" menu */
export type CustomLayerAction = {
  action: SettingsTreeNodeActionItem;
  handler: (instanceId: string) => void;
};

// Maximum number of objects to present as selection options in a single click
const MAX_SELECTIONS = 10;
/** What a pick can hit; the selected object is on a layer of its own */
type PickLayer = "selected" | "default" | "all";
/** Picks to try while the picked object keeps changing before the result is read back */
const MAX_STALE_PICKS = 3;
/** Longest wait between repaints while transform history batches arrive */
const HISTORY_REPAINT_MS = 250;

/** Faces turned away from the main light are shaded by how much of the ground they see */
const SKY_LIGHT = 0xffffff;
const GROUND_LIGHT = 0x6b7280;

// NOTE: These do not use .convertSRGBToLinear() since background color is not
// affected by gamma correction
const LIGHT_BACKDROP = new THREE.Color(palette.light.background.default);
const DARK_BACKDROP = new THREE.Color(palette.dark.background.default);

// Define rendering layers for multipass rendering used for the selection effect

const FOLLOW_TF_PATH = ["general", "followTf"];
const FIXED_FRAME_PATH = ["general", "fixedFrame"];
const FIXED_FRAME_NOT_CONNECTED = "FIXED_FRAME_NOT_CONNECTED";
/** Expected until the first transform arrives, so it is not reported in the panel log. */
export const NO_FRAME_SELECTED = "NO_FRAME_SELECTED";
const CYCLE_DETECTED = "CYCLE_DETECTED";
const FOLLOW_FRAME_NOT_FOUND = "FOLLOW_FRAME_NOT_FOUND";
const ADD_TRANSFORM_ERROR = "ADD_TRANSFORM_ERROR";
const INVALID_TRANSFORM = "INVALID_TRANSFORM";

/** A zero or non-finite quaternion has no rotation; normalizing it would poison the tree with NaN */
export function isValidTransform(t: Vector3, q: Quaternion): boolean {
  const norm2 = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
  return (
    Number.isFinite(t.x) &&
    Number.isFinite(t.y) &&
    Number.isFinite(t.z) &&
    Number.isFinite(norm2) &&
    norm2 > 1e-12
  );
}
const LABEL_ATLAS_ERROR = "LABEL_ATLAS_ERROR";

// An extensionId for creating the top-level settings nodes such as "Topics" and
// "Custom Layers"
const RENDERER_ID = "foxglove.Renderer";

const TRANSFORM_SCHEMAS = [
  FRAME_TRANSFORM_DATATYPES,
  FRAME_TRANSFORMS_DATATYPES,
  TF_DATATYPES,
  TRANSFORM_STAMPED_DATATYPES,
];

const WAITING_FOR_TIMESTAMP_SYNC_HUD_ITEM: HUDItem = {
  id: "WAITING_FOR_TIMESTAMP_SYNC",
  group: RENDERER_ID,
  getMessage: () => i18next.t("threeDee:waitingForSyncMessages"),
  displayType: "notice",
};
/**
 * temp variables declared here to avoid unnecessary allocations and
 * subsequent garbage collection in high frequency operations
 */
const tempColor = new THREE.Color();
const tempVec2 = new THREE.Vector2();
// for transforms
const tempVec3: vec3 = [0, 0, 0];
const tempQuat: quat = [0, 0, 0, 1];
const tempTransform = Transform.Identity();

/**
 * three's WebGPU renderer starts a requestAnimationFrame loop on its first `render()` and never stops
 * it, even with no animation loop set. That loop only advances the node frame (frame id and time),
 * yet keeps every panel waking the browser 60 times a second while paused. We render on demand:
 * stop the loop and return the frame advance for the renderer to call once per drawn frame. Pick
 * passes and compute() calls in between reuse the current frame, so three's per-frame caches
 * (shadow maps among them) are not redrawn for them.
 */
export function stopThreeAnimationLoop(gl: THREE.WebGPURenderer): () => void {
  const internals = gl as unknown as {
    _animation?: { start?: () => void; stop?: () => void } | null;
  };
  const { _animation: animation } = internals;
  // Private three API: if a three upgrade renames it, keep rendering with the loop running
  if (animation?.stop == undefined) {
    log.warn("three.js internals changed; its idle animation loop keeps running");
    return () => {};
  }
  animation.stop();
  // Not a function made here: inlined into a method of Renderer by the minifier, it would keep that
  // renderer alive as long as three's (see Renderer.dispose)
  animation.start = _.noop;
  return () => {
    gl.updateFrame();
  };
}

type StaticTransform = {
  /** Topic it came from, so it can be dropped when the topic goes away */
  topic: string;
  parentFrameId: string;
  childFrameId: string;
  stamp: bigint;
  translation: Vector3;
  rotation: Quaternion;
};

/**
 * An extensible 3D renderer attached to a `HTMLCanvasElement`,
 * `WebGLRenderingContext`, and `SettingsTree`.
 */
const TEXTURE_TOO_LARGE = "TEXTURE_TOO_LARGE";
const UNREADABLE_MESSAGE = "UNREADABLE_MESSAGE";
const POINTS_NOT_DRAWN = "POINTS_NOT_DRAWN";

/** Settings path of the renderable `object` belongs to; children may carry an empty one */
function settingsPathOf(object: THREE.Object3D): Path | undefined {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    const path = (node.userData as { settingsPath?: Path }).settingsPath;
    if (path && path.length > 0) {
      return path;
    }
  }
  return undefined;
}

/**
 * Drawing time of all renderers in the current display frame (rAF callbacks of one frame get the
 * same timestamp). A 120 Hz frame is 8.3 ms, and the rest of the app needs some of it.
 */
const FRAME_DRAW_BUDGET_MS = 4;
const drawFrame = { time: -1, spentMs: 0 };
/** The first view follows the topics that arrive this long after the first one, then stays. */
const FIRST_VIEW_SETTLE_MS = 1000;
const FIRST_VIEW_CHECK_MS = 100;
/** The camera is at rest once it hasn't moved for this long: draw at full resolution again */
const CAMERA_REST_MS = 150;

export class Renderer extends EventEmitter<RendererEvents> {
  public readonly interfaceMode: InterfaceMode;
  #canvas: HTMLCanvasElement;
  /** The window the canvas is in: a popped-out panel has its own */
  public readonly ownerWindow: Window & typeof globalThis;
  // The label atlas never shrinks, so an overflow stays true across clear()
  #labelAtlasError: string | undefined;
  public readonly gl: THREE.WebGPURenderer;
  /** Set once the WebGPU device is ready; until then frames update the scene without drawing */
  #gpuReady = false;
  /** Layers with a POINTS_NOT_DRAWN error, by joined path */
  #skippedPointPaths = new Map<string, Path>();
  #measuringGpu = false;
  /** The last measurement had no result, as on GPUs without timestamp queries */
  #gpuTimeMissing = false;
  /** For the performance card in the app bar */
  #drawStats: DrawStatsSource;
  #removeDrawStats: () => void;
  /** Resolves once the GPU is ready to draw (or failed to start; see gpuError) */
  public readonly ready: Promise<void>;
  /** Why WebGPU could not start, if it couldn't (also emitted as `gpuUnsupported`) */
  public gpuError: Error | undefined;
  /** Set once the device is lost (emitted as `gpuLost` unless it happened during startup) */
  public gpuLost = false;
  public readonly sharedMap?: SharedMap;

  public customCameraModels: CameraModelsMap = new Map();

  public debugPicking = false;
  public config: Immutable<RendererConfig>;
  public settings: SettingsManager;
  // [{ name, datatype }]
  public topics: ReadonlyArray<Topic> | undefined;
  // topicName -> { name, datatype }
  public topicsByName: ReadonlyMap<string, Topic> | undefined;
  // parameterKey -> parameterValue
  public parameters: ReadonlyMap<string, ParameterValue> | undefined;
  // variableName -> variableValue
  public variables: ReadonlyMap<string, VariableValue> = new Map();
  /** Point filters run on the GPU where it can do the same as the CPU */
  public filterPointsOnGpu = true;
  // extensionId -> SceneExtension
  public sceneExtensions = new Map<string, SceneExtension>();
  // datatype -> RendererSubscription[]
  public schemaSubscriptions = new Map<string, RendererSubscription[]>();
  // topicName -> RendererSubscription[]
  public topicSubscriptions = new Map<string, RendererSubscription[]>();

  /** HUD manager instance */
  public hud;
  /** Holds back messages on topics marked "Sync" until their timestamps match */
  #timestampSync = new TimestampSynchronizer();
  /** Inputs `#timestampSync`'s topics were last computed from */
  #timestampSyncInputs: [unknown, unknown] = [undefined, undefined];
  /** Items to display in the HUD */
  public hudItems: HUDItem[] = [];
  // layerId -> { action, handler }
  #customLayerActions = new Map<string, CustomLayerAction>();
  #scene: THREE.Scene;
  #dirLight: THREE.DirectionalLight;
  /** Camera-attached directional light used when `scene.mainLightMode` is `"headlight"` */
  readonly #headLight: THREE.DirectionalLight;
  #hemiLight: THREE.HemisphereLight;
  public input: Input;
  public readonly outlineMaterial = new THREE.LineBasicMaterial({ dithering: true });
  public readonly instancedOutlineMaterial = new InstancedLineMaterial({ dithering: true });

  /** only public for testing - prefer to use `getCameraState` instead */
  public cameraHandler: ICameraHandler;

  #imageModeExtension?: ImageMode;

  public measurementTool: MeasurementTool;
  public publishClickTool: PublishClickTool;
  /** True while clicks pick frames for the frame-to-frame measurement instead of selecting */
  public framePicking = false;

  // Are we connected to a ROS data source? Normalize coordinate frames if so by
  // stripping any leading "/" prefix. See `normalizeFrameId()` for details.
  public ros = false;

  #picker: Picker;
  /** Draws every point set (point clouds, scans, depth clouds) with compute rasterization */
  public readonly pointRaster: PointRaster;
  #selectionBackdropScene: THREE.Scene;
  #selectionBackdrop: ScreenOverlay;
  #selectedRenderable: PickedRenderable | undefined;
  /** The selected renderable was removed or shows something else; see #followSelection */
  #selectionLost = false;
  #placementRecording: PlacementRecording | undefined;
  public colorScheme: "dark" | "light" = "light";
  public modelCache: ModelCache;

  public transformTree = new TransformTree();
  readonly #staticTransformCache = new Map<string, StaticTransform>();
  /**
   * Static transforms read into an earlier window's tree (see addTransformMessages), cached once
   * that window is merged, and only over older ones
   */
  readonly #earlierStatics = new WeakMap<TransformTree, StaticTransform[]>();
  #ingestingInto?: TransformTree;
  #touchedFrameIds: Set<string> | undefined;

  public coordinateFrameList: SelectEntry[] = [];
  // While > 0, transform tree changes are collected and announced once at the end of the batch
  #transformTreeBatchDepth = 0;
  #transformTreeDirty = false;
  public currentTime = 0n;
  /** Reads what a topic received at one time again; set by the panel if its source can do that */
  public readMessagesAt:
    | ((topic: string, receiveTime: bigint) => Promise<readonly MessageEvent[]>)
    | undefined;
  public fixedFrameId: string | undefined;
  /** Whether playback left out messages since the last seek: at a high speed or for sync */
  public hasSkippedMessages = false;
  /** Whether the transforms around the current time are being read again after a seek */
  public isReadingTransforms = false;
  public followFrameId: string | undefined;

  public labelPool = new PickableLabelPool({ fontFamily: fontMonospace });
  public markerPool = new MarkerPool(this);
  public sharedGeometry = new SharedGeometry();

  #pickingEnabled = false;
  /** Latest click and hover pick, so only its readback reports */
  #clickPickRequest = 0;
  #hoverPickRequest = 0;
  #rendering = false;
  #disposed = false;
  /** Only ImageMode is subscribed, see enableImageOnlySubscriptionMode */
  #imageOnlySubscriptionMode = false;
  #animationFrame?: number;
  /** The view travels to a new place: what is drawn meanwhile. The config holds `to` already. */
  #cameraGlide?: { from: CameraState; to: CameraState; startTime: number | undefined };
  /** Set while the camera may still move to fit the first data, see #frameFirstView. */
  #firstView?: {
    initial: CameraState;
    state: CameraState;
    /** The axis scale the view set last; another one is the user's. */
    axisScale: number | undefined;
    until: number;
    nextCheck: number;
  };
  #stopWatchingDevice?: () => void;
  #forgetDeviceErrors?: () => void;
  /** Advances three's node frame; once per drawn frame (see stopThreeAnimationLoop) */
  #advanceNodeFrame = (): void => {};
  #historyRepaintTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #motionResolution = new MotionResolution();
  readonly #disposeAfterDraw: { dispose: () => void }[] = [];
  #cameraRestTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts camera rests, so a frame of an earlier move doesn't count toward the next one */
  #cameraRests = 0;
  /** Display refresh interval, estimated from animation frame timestamps */
  #refreshMs = 1000 / 60;
  #lastFrameTime: number | undefined;
  /** When the last frame started drawing, after its scene updates */
  #sceneDrawStart = 0;
  #historyRepaintPending = false;
  #cameraSyncError: undefined | string;
  #devicePixelRatioMediaQuery?: MediaQueryList;
  #fetchAsset: BuiltinPanelExtensionContext["unstable_fetchAsset"];

  public readonly displayTemporaryError?: (str: string) => void;

  public constructor(args: {
    canvas: HTMLCanvasElement;
    sharedMap?: SharedMap;
    config: Immutable<RendererConfig>;
    interfaceMode: InterfaceMode;
    customCameraModels: CameraModelsMap;
    fetchAsset: BuiltinPanelExtensionContext["unstable_fetchAsset"];
    displayTemporaryError?: (message: string) => void;
    /** Nobody picked a camera view yet: choose one that fits the first data. */
    framesFirstData?: boolean;
  }) {
    super();
    this.customCameraModels = args.customCameraModels;
    this.displayTemporaryError = args.displayTemporaryError;
    // NOTE: Global side effect
    THREE.Object3D.DEFAULT_UP = new THREE.Vector3(0, 0, 1);

    const interfaceMode = (this.interfaceMode = args.interfaceMode);
    const canvas = (this.#canvas = args.canvas);
    this.sharedMap = args.sharedMap;
    this.ownerWindow = canvas.ownerDocument.defaultView ?? window;
    // React's development build reads the properties of what is in props, a few levels deep. A
    // window lists its iframes, and reading an extension's frame throws.
    Object.defineProperty(this, "ownerWindow", { enumerable: false });
    const config = (this.config = args.config);
    this.#fetchAsset = args.fetchAsset;

    this.hud = new HUDItemManager(this.#onHUDItemsChange);

    this.settings = new SettingsManager(baseSettingsTree(this.interfaceMode));
    this.settings.decorateEntry = this.#addSyncField;
    this.settings.on("update", () => this.emit("settingsTreeChange", this));
    // Add the top-level nodes first so merging happens in the correct order.
    // Another approach would be to modify SettingsManager to allow merging parent
    // nodes in after their children
    this.settings.setNodesForKey(RENDERER_ID, []);
    this.updateCustomLayersCount();

    this.gl = new THREE.WebGPURenderer({
      canvas,
      alpha: true,
      antialias: true,
      // Line materials use a stencil prepass
      stencil: true,
      // Fixed at creation; the panel recreates the renderer when this setting changes
      logarithmicDepthBuffer: config.scene.logDepth === true,
    });
    this.ready = this.#initGpu();
    this.gl.autoClear = false;
    this.gl.info.autoReset = false;
    this.gl.sortObjects = true;
    this.#applyPixelRatio();

    let width = canvas.width;
    let height = canvas.height;
    if (canvas.parentElement) {
      width = canvas.parentElement.clientWidth;
      height = canvas.parentElement.clientHeight;
      this.gl.setSize(width, height);
    }

    this.labelPool.addEventListener("error", ({ error }) => {
      this.#labelAtlasError = error.message;
      this.settings.errors.add(["scene"], LABEL_ATLAS_ERROR, error.message);
    });

    this.modelCache = new ModelCache({
      upAxes: this.#modelUpAxes(),
      onUpAxisSettingUsed: () => {
        this.sceneExtensions.get(SceneSettings.extensionId)?.updateSettingsTree();
      },
      edgeMaterial: this.outlineMaterial,
      fetchAsset: this.#fetchAsset,
    });

    this.#scene = new THREE.Scene();
    // Every draw and pick of the scene updates its world matrices first (the point raster needs
    // them before render()); render() would walk the whole graph a second time
    this.#scene.matrixWorldAutoUpdate = false;

    this.#dirLight = new THREE.DirectionalLight(SKY_LIGHT, DEFAULT_DIRECTIONAL_LIGHT_INTENSITY);
    // Mostly from above, so that the top, the lit and the shaded sides of a box all differ
    this.#dirLight.position.set(0.6, 1, 1.8);
    this.#dirLight.layers.enableAll();

    this.#headLight = new THREE.DirectionalLight(SKY_LIGHT, DEFAULT_DIRECTIONAL_LIGHT_INTENSITY);
    this.#headLight.layers.enableAll();

    this.#hemiLight = new THREE.HemisphereLight(
      SKY_LIGHT,
      GROUND_LIGHT,
      DEFAULT_HEMISPHERE_LIGHT_INTENSITY,
    );
    this.#hemiLight.layers.enableAll();

    this.#scene.add(this.#dirLight);
    this.#scene.add(this.#hemiLight);
    this.updateSceneRenderSettings();

    this.on("cameraMove", this.#onCameraMove);

    this.input = new Input(canvas, () => this.cameraHandler.getActiveCamera());
    this.input.on("resize", (size) => {
      this.#resizeHandler(size);
    });
    this.input.on("click", (cursorCoords) => {
      this.#clickHandler(cursorCoords);
    });

    // Hover picking on mousemove, one at a time and at most every HOVER_PICK_THROTTLE_MS. Moves in
    // between are remembered, so the last pick is always at where the cursor stopped.
    // Mouse position is emitted on every move for smooth tooltip following.
    let isHoverPicking = false;
    let pendingHoverCoords: THREE.Vector2 | undefined;
    let isMouseDown = false;
    const hoverPick = (cursorCoords: THREE.Vector2) => {
      isHoverPicking = true;
      const throttled = new Promise((resolve) => setTimeout(resolve, HOVER_PICK_THROTTLE_MS));
      void Promise.all([this.#hoverHandler(cursorCoords), throttled]).finally(() => {
        isHoverPicking = false;
        const pending = pendingHoverCoords;
        pendingHoverCoords = undefined;
        if (pending && !this.#disposed && !isMouseDown && this.#pickingEnabled) {
          hoverPick(pending);
        }
      });
    };
    const endHover = () => {
      pendingHoverCoords = undefined;
      this.#endHover();
    };
    this.input.on("mousedown", () => {
      isMouseDown = true;
      endHover();
    });
    this.input.on("mouseup", () => {
      isMouseDown = false;
    });
    this.input.on("mouseleave", endHover);
    // Zooming moves the scene under the cursor
    this.input.on("wheel", endHover);
    this.input.on("mousemove", (cursorCoords) => {
      if (isMouseDown || !this.#pickingEnabled) {
        return;
      }
      this.emit("hoverMoved", cursorCoords, this);
      if (isHoverPicking) {
        // Input reuses its vector
        pendingHoverCoords = (pendingHoverCoords ?? new THREE.Vector2()).copy(cursorCoords);
        return;
      }
      hoverPick(cursorCoords);
    });

    this.#picker = new Picker(this.gl, this.#scene, (camera, hidden) => {
      this.pointRaster.preparePick(camera, hidden);
    });
    this.pointRaster = new PointRaster(this.gl, this.#scene, {
      logDepth: config.scene.logDepth === true,
    });

    this.#selectionBackdrop = new ScreenOverlay(this);
    this.#selectionBackdropScene = new THREE.Scene();
    this.#selectionBackdropScene.add(this.#selectionBackdrop);

    const renderSize = this.gl.getDrawingBufferSize(tempVec2);

    this.measurementTool = new MeasurementTool(this);
    this.publishClickTool = new PublishClickTool(this);
    this.#addSceneExtension(this.measurementTool);
    this.#addSceneExtension(this.publishClickTool);

    const aspect = renderSize.width / renderSize.height;
    switch (interfaceMode) {
      case "image": {
        this.#imageModeExtension = new ImageMode(this);
        this.cameraHandler = this.#imageModeExtension;
        this.#imageModeExtension.addEventListener("hasModifiedViewChanged", () => {
          this.emit("resetViewChanged", this);
        });
        this.#addSceneExtension(this.#imageModeExtension);
        break;
      }
      case "3d": {
        this.cameraHandler = new CameraStateSettings(this, this.#canvas, aspect);
        this.#addSceneExtension(this.cameraHandler);
        break;
      }
    }

    for (const [init, modes] of SCENE_EXTENSIONS) {
      if (modes == undefined || modes.includes(interfaceMode)) {
        this.#addSceneExtension(init(this));
      }
    }

    log.debug(
      `Renderer initialized with scene extensions ${Array.from(this.sceneExtensions.keys()).join(
        ", ",
      )}`,
    );

    if (interfaceMode === "image" && config.imageMode.calibrationTopic == undefined) {
      this.enableImageOnlySubscriptionMode();
    } else {
      this.#addTransformSubscriptions();
      this.#addSubscriptionsFromSceneExtensions();
    }

    this.#watchDevicePixelRatio();
    this.#canvas.ownerDocument.addEventListener("visibilitychange", this.#onVisibilityChange);

    this.#drawStats = {
      element: canvas,
      totals: undefined,
      redraw: () => {
        this.queueAnimationFrame();
      },
    };
    this.#removeDrawStats = addDrawStatsSource(this.#drawStats);

    this.setCameraState(config.cameraState);
    if (args.framesFirstData === true) {
      this.#firstView = {
        initial: config.cameraState,
        state: config.cameraState,
        axisScale: undefined,
        until: Infinity,
        nextCheck: 0,
      };
    }
    this.sharedMap?.attach(this, this.#drawScene);
    this.animationFrame();
  }

  /**
   * Starts the WebGPU device. There is no WebGL fallback: three.js would silently pick its WebGL2
   * backend, which can't run the compute passes, so that is reported as an error instead.
   */
  async #initGpu(): Promise<void> {
    try {
      const device = await getGpuDevice();
      // A replacement renderer may already be starting on this canvas
      if (this.#disposed) {
        return;
      }
      if (!device) {
        this.#reportGpuError(
          new Error(
            i18next.t(
              this.interfaceMode === "image"
                ? "threeDee:webGpuRequiredForImages"
                : "threeDee:webGpuRequired",
            ),
          ),
        );
        return;
      }
      // The renderer copied its parameters; hand it the shared device before it creates its own
      (this.gl.backend as unknown as { parameters: { device?: GPUDevice } }).parameters.device =
        device;
      // Installed first: a device that is already lost reports it at once, before the panel may
      // have subscribed to `gpuLost`
      const threeOnDeviceLost = this.gl.onDeviceLost;
      this.gl.onDeviceLost = (info) => {
        // three marks itself lost and skips further draws
        threeOnDeviceLost.call(this.gl, info);
        const wasReady = this.#gpuReady;
        this.#gpuReady = false;
        this.gpuLost = true;
        if (wasReady && !this.#disposed) {
          this.emit("gpuLost", this);
        }
      };
      this.#stopWatchingDevice = onGpuDeviceLost(device, (info) => {
        const { message, reason } = info;
        this.gl.onDeviceLost({ api: "WebGPU", message, reason, originalEvent: info });
      });
      await this.gl.init();
      // three put a handler on the shared device that holds its renderer. Another panel's may have
      // replaced it by the time this one closes.
      const onError = device.onuncapturederror;
      this.#forgetDeviceErrors = () => {
        if (device.onuncapturederror === onError) {
          device.onuncapturederror = null;
        }
      };
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set while awaiting init
      if (this.#disposed) {
        this.#forgetDeviceErrors();
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set while awaiting init
      if (this.#disposed || this.gpuLost) {
        return;
      }
      if ((this.gl.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend !== true) {
        throw new Error("three.js fell back to WebGL");
      }
      this.#advanceNodeFrame = stopThreeAnimationLoop(this.gl);
      this.#gpuReady = true;
      for (const extension of this.sceneExtensions.values()) {
        extension.gpuReady();
      }
      this.queueAnimationFrame();
    } catch (error) {
      log.error(error);
      // The browser has WebGPU (or there would be no device), so it is a startup failure
      this.#reportGpuError(
        new Error(i18next.t("threeDee:webGpuStartFailed", { error: toError(error).message })),
      );
    }
  }

  /**
   * Whether a `width` x `height` texture fits the GPU, reporting a settings error on `topic` when
   * it doesn't (WebGPU rejects it, which would invalidate the whole frame). Until the device is
   * ready this checks against WebGPU's guaranteed 8192; SceneExtension.gpuReady runs it again.
   */
  public checkTextureSize(topic: string, width: number, height: number): boolean {
    const limit =
      (this.gl.backend as { device?: GPUDevice | null }).device?.limits.maxTextureDimension2D ??
      8192;
    const fits = width <= limit && height <= limit;
    if (fits) {
      this.settings.errors.removeFromTopic(topic, TEXTURE_TOO_LARGE);
    } else {
      this.settings.errors.addToTopic(
        topic,
        TEXTURE_TOO_LARGE,
        `${width} x ${height} cells is larger than this GPU's texture limit of ${limit} per side`,
      );
    }
    return fits;
  }

  #reportGpuError(error: Error): void {
    this.gpuError = error;
    this.emit("gpuUnsupported", error, this);
  }

  /**
   * Draws a frame and measures its GPU time, unless the last measurement is still on its way: three
   * reads it back when the next frame is drawn.
   */
  #drawTimed(draw: () => void): void {
    if (this.#measuringGpu) {
      draw();
      return;
    }
    const timer = new THREE.GPUTimer(this.gl);
    timer.begin();
    try {
      draw();
    } finally {
      void this.#readGpuTime(timer);
    }
  }

  async #readGpuTime(timer: THREE.GPUTimer): Promise<void> {
    this.#measuringGpu = true;
    try {
      const delta = (await timer.end())?.delta;
      this.#gpuTimeMissing = delta == undefined;
      if (this.#drawStats.totals && delta != undefined) {
        this.#drawStats.totals.gpuMs = delta;
      }
    } finally {
      this.#measuringGpu = false;
    }
  }

  #onHUDItemsChange = () => {
    this.hudItems = this.hud.getHUDItems();
    this.emit("hudItemsChanged", this);
  };

  #onVisibilityChange = () => {
    if (this.#canvas.ownerDocument.visibilityState === "visible") {
      this.queueAnimationFrame();
    }
  };

  #onDevicePixelRatioChange = () => {
    log.debug(`devicePixelRatio changed to ${this.ownerWindow.devicePixelRatio}`);
    this.#resizeHandler(this.input.canvasSize);
    this.#watchDevicePixelRatio();
  };

  #watchDevicePixelRatio() {
    this.#devicePixelRatioMediaQuery = this.ownerWindow.matchMedia(
      `(resolution: ${this.ownerWindow.devicePixelRatio}dppx)`,
    );
    this.#devicePixelRatioMediaQuery.addEventListener("change", this.#onDevicePixelRatioChange, {
      once: true,
    });
  }

  public dispose(): void {
    if (this.#disposed) {
      return;
    }
    // Save a camera move that is still waiting for the camera to rest, while the panel still
    // listens for config changes, so the next renderer starts from it
    this.cameraHandler.commitPendingCameraState();
    this.#disposed = true;
    this.sharedMap?.detach(this);
    if (this.#animationFrame != undefined) {
      this.ownerWindow.cancelAnimationFrame(this.#animationFrame);
      this.#animationFrame = undefined;
    }
    clearTimeout(this.#historyRepaintTimer);
    clearTimeout(this.#cameraRestTimer);
    log.warn(`Disposing renderer`);
    this.#removeDrawStats();
    this.#devicePixelRatioMediaQuery?.removeEventListener("change", this.#onDevicePixelRatioChange);
    this.#canvas.ownerDocument.removeEventListener("visibilitychange", this.#onVisibilityChange);
    this.removeAllListeners();

    this.settings.removeAllListeners();
    this.input.removeAllListeners();

    for (const extension of this.sceneExtensions.values()) {
      extension.dispose();
    }
    this.sceneExtensions.clear();
    this.#disposeReplaced();
    this.sharedGeometry.dispose();
    this.modelCache.dispose();

    this.#headLight.removeFromParent();
    this.#headLight.target.removeFromParent();
    this.#headLight.dispose();
    this.labelPool.dispose();
    this.markerPool.dispose();
    this.#picker.dispose();
    this.pointRaster.dispose();
    this.input.dispose();
    this.#stopWatchingDevice?.();
    this.#forgetDeviceErrors?.();
    // three may still hold its renderer, which must not hold this one
    this.gl.onDeviceLost = _.noop;
    // Rejects when startup failed, which was already reported
    this.gl.dispose().catch((error: unknown) => {
      log.debug(error);
    });
  }

  public cameraSyncError(): undefined | string {
    return this.#cameraSyncError;
  }

  public setCameraSyncError(error: undefined | string): void {
    this.#cameraSyncError = error;
    // Updates the settings tree for camera state settings to account for any changes in the config.
    this.cameraHandler.updateSettingsTree();
  }

  public getPixelRatio(): number {
    return this.gl.getPixelRatio();
  }

  /**
   *
   * @param currentTime what renderer.currentTime will be set to
   */
  public setCurrentTime(newTimeNs: bigint): void {
    this.currentTime = newTimeNs;
    this.transformTree.setReceivedUntil(newTimeNs);
  }

  /**
   * Updates renderer state according to seek delta. Handles clearing of future state and resetting of allFrames cursor if seeked backwards
   * Should be called after `setCurrentTime` as been called
   * @param oldTime used to determine if seeked backwards
   */
  public handleSeek(oldTimeNs: bigint): void {
    // A complete tree holds the whole history, so it is right at any time. Otherwise transforms
    // from the future of the new time must go.
    const movedBack = this.currentTime < oldTimeNs && !this.transformTree.isComplete();
    // A seek that didn't move the playhead (e.g. a subscription change while paused) delivers the
    // frames this panel already shows: keep the decoded video instead of decoding its GOP again
    const keepVideo = this.currentTime === oldTimeNs;

    for (const extension of this.sceneExtensions.values()) {
      if (isDecayHistoryIngest(extension)) {
        extension.keepHistory();
      }
    }
    this.hasSkippedMessages = false;

    // One tree update for the clear and the static transforms put back
    this.#batchTransformTreeUpdates(() => {
      this.clear({ clearTransforms: movedBack, preserveStaticTransforms: movedBack, keepVideo });
      if (movedBack) {
        this.#reapplyStaticTransforms();
      }
    });
  }

  /**
   * Feed the transform history of a recording (range reads, see ThreeDeeRender) straight into the
   * transform tree. Samples already in the tree are replaced, so overlapping reads are harmless.
   */
  public addTransformMessages(
    messageEvents: readonly MessageEvent[],
    /** Collects the child frames these messages gave a transform */
    touchedFrameIds?: Set<string>,
    /**
     * The tree to add them to instead of the renderer's: an earlier window of a playhead-first
     * read, put in front with prependTransformHistory once complete
     */
    into?: TransformTree,
  ): void {
    this.#touchedFrameIds = touchedFrameIds;
    this.#batchTransformTreeUpdates(() => {
      const tree = this.transformTree;
      // Changes to an earlier window's tree don't change the frames shown yet
      const dirty = this.#transformTreeDirty;
      this.transformTree = into ?? tree;
      this.#ingestingInto = into;
      try {
        for (const messageEvent of messageEvents) {
          for (const subscription of this.schemaSubscriptions.get(messageEvent.schemaName) ?? []) {
            if (subscription.preload === true) {
              subscription.handler(messageEvent);
            }
          }
        }
      } finally {
        this.transformTree = tree;
        this.#ingestingInto = undefined;
        if (into) {
          this.#transformTreeDirty = dirty;
        }
      }
    });
    this.#touchedFrameIds = undefined;
    if (into) {
      return;
    }
    // A batch can replace or thin samples that are on screen, even one received after the current
    // time, so every non-empty batch repaints, throttled
    if (messageEvents.length > 0) {
      this.#queueHistoryRepaint();
    }
  }

  #reportCycle(parentFrameId: string, childFrameId: string): void {
    this.settings.errors.add(
      ["transforms", `frame:${childFrameId}`],
      CYCLE_DETECTED,
      `Transform tree cycle detected: Received transform with parent "${parentFrameId}" and child "${childFrameId}", but "${childFrameId}" is already an ancestor of "${parentFrameId}". Transform message dropped.`,
    );
  }

  /** Puts `earlier` (see addTransformMessages) in front of the transform tree's history */
  public prependTransformHistory(earlier: TransformTree): void {
    const cyclic = this.transformTree.prepend(earlier);
    for (const { frameId, parentFrameId } of cyclic) {
      this.#reportCycle(parentFrameId, frameId);
    }
    for (const pending of this.#earlierStatics.get(earlier) ?? []) {
      // Dropped from the tree: cached, a history reset would restore it over the newer link
      if (
        cyclic.some(
          ({ frameId, parentFrameId }) =>
            frameId === pending.childFrameId && parentFrameId === pending.parentFrameId,
        )
      ) {
        continue;
      }
      const cached = this.#staticTransformCache.get(pending.childFrameId);
      if (!cached || cached.stamp < pending.stamp) {
        this.#staticTransformCache.set(pending.childFrameId, pending);
      }
    }
    this.#earlierStatics.delete(earlier);
    this.#transformTreeUpdated();
    this.#queueHistoryRepaint();
  }

  /**
   * Repaints for history reads at most every HISTORY_REPAINT_MS, plus once after the last batch:
   * a full frame per batch would hold the main thread and slow the read down
   */
  #queueHistoryRepaint(): void {
    if (this.#historyRepaintTimer != undefined) {
      this.#historyRepaintPending = true;
      return;
    }
    this.queueAnimationFrame();
    this.#historyRepaintTimer = setTimeout(() => {
      this.#historyRepaintTimer = undefined;
      if (this.#historyRepaintPending) {
        this.#historyRepaintPending = false;
        this.#queueHistoryRepaint();
      }
    }, HISTORY_REPAINT_MS);
  }

  /**
   * Starts the transform history over: clears the tree and drops cached static transforms from
   * topics no longer read, then restores the remaining static ones.
   */
  public resetTransformHistory(topics: ReadonlySet<string>): void {
    for (const [childFrameId, { topic }] of this.#staticTransformCache) {
      if (!topics.has(topic)) {
        this.#staticTransformCache.delete(childFrameId);
      }
    }
    this.transformTree.setComplete(false);
    this.transformTree.clear();
    this.#reapplyStaticTransforms();
    this.#transformTreeUpdated();
  }

  /** Whether the topic's transforms are static: the per-topic setting, else the naming default */
  public isStaticTransformTopic(topic: string): boolean {
    return (
      this.config.scene.transforms?.staticTopics?.[topic] ?? defaultIsStaticTransformTopic(topic)
    );
  }

  public setStaticTransformTopic(topic: string, { isStatic }: { isStatic: boolean }): void {
    this.updateConfig((draft) => {
      draft.scene.transforms = {
        ...draft.scene.transforms,
        staticTopics: { ...draft.scene.transforms?.staticTopics, [topic]: isStatic },
      };
    });
    if (!isStatic) {
      // Its transforms must no longer survive seeks and history resets
      for (const [childFrameId, cached] of this.#staticTransformCache) {
        if (cached.topic === topic) {
          this.#staticTransformCache.delete(childFrameId);
        }
      }
    }
  }

  /** Names of the data source's topics carrying transforms */
  public transformTopicNames(): string[] {
    return (this.topics ?? [])
      .filter((topic) =>
        TRANSFORM_SCHEMAS.some((schemas) => topicIsConvertibleToSchema(topic, schemas)),
      )
      .map((topic) => topic.name);
  }

  /** Whether the frame's transform came from a static transform topic */
  public isStaticTransformFrame(frameId: string): boolean {
    return this.#staticTransformCache.has(frameId);
  }

  /**
   * Whether a sample's age doesn't matter: it is the frame's static transform (the frame may have
   * others), or a joint of a robot model, which is added without a time
   */
  public isStaticSample(
    frameId: string,
    parentFrameId: string,
    time: bigint,
    sample: Transform,
  ): boolean {
    const cached = this.#staticTransformCache.get(frameId);
    if (cached?.parentFrameId === parentFrameId) {
      const { translation: t, rotation: q } = cached;
      tempTransform.setPositionRotation([t.x, t.y, t.z], [q.x, q.y, q.z, q.w]);
      return (
        vec3.equals(tempTransform.position(), sample.position()) &&
        quat.equals(tempTransform.rotation(), sample.rotation())
      );
    }
    const urdfs = this.sceneExtensions.get(Urdfs.extensionId);
    return time === 0n && urdfs instanceof Urdfs && urdfs.hasJointTo(frameId);
  }

  #reapplyStaticTransforms(): void {
    const cache = this.#staticTransformCache;
    this.#batchTransformTreeUpdates(() => {
      for (const [childFrameId, { parentFrameId, stamp, translation, rotation }] of cache) {
        const result = this.addTransform(parentFrameId, childFrameId, stamp, translation, rotation);
        if (!isAddedTransform(result)) {
          // The cached transform no longer fits the tree (e.g. an intervening dynamic transform
          // now makes it cyclic); drop it so later backward seeks stop retrying it.
          cache.delete(childFrameId);
        }
      }
    });
  }

  /**
   * Clears:
   *  - Rendered objects (a backfill is performed to ensure that they are regenerated with new messages from current frame)
   *  - Errors in settings. Messages that caused errors in the past are cleared, but will be re-added if they are still causing errors when read in.
   *  - [Optional] Transform tree. This should be set to true when a seek to a previous time is performed in order to flush potential future state to the newly set time.
   * @param {Object} params - modifiers to the clear operation
   * @param {boolean} params.clearTransforms - whether to clear the transform tree. This should be set to true when a seek to a previous time is performed in order
   * order to flush potential future state to the newly set time.
   * Order to clear ImageMode renderables or not. Defaults to true. Not relevant in 3D panel.
   * @param {boolean} params.clearImageModeExtension - whether to reset ImageMode renderables in clear.
   * @param {boolean} params.preserveStaticTransforms - whether to preserve the static transform cache during a transform tree clear.
   * @param {boolean} params.keepVideo - the playhead didn't move: image extensions keep their video decoders.
   */
  public clear({
    clearTransforms,
    clearImageModeExtension = true,
    preserveStaticTransforms = false,
    keepVideo = false,
  }: {
    clearTransforms?: boolean;
    clearImageModeExtension?: boolean;
    preserveStaticTransforms?: boolean;
    keepVideo?: boolean;
  } = {}): void {
    this.#clearSubscriptionQueues();
    if (clearTransforms === true) {
      this.#clearTransformTree(preserveStaticTransforms);
    }
    this.settings.errors.clear();
    if (this.#labelAtlasError != undefined) {
      this.settings.errors.add(["scene"], LABEL_ATLAS_ERROR, this.#labelAtlasError);
    }
    this.hud.clear();
    this.#timestampSync.clear();

    for (const extension of this.sceneExtensions.values()) {
      if (!clearImageModeExtension && extension === this.#imageModeExtension) {
        continue;
      }
      extension.removeAllRenderables({ keepVideo });
    }
    // Before the removed objects are used again
    this.#followSelection();
    this.queueAnimationFrame();
  }

  /**
   * Disposes `object`, already out of the scene, at the end of the next frame. three frees a shader
   * with the last object that uses it. After a seek the next frame draws the same kind of objects
   * again, so disposing the old ones first would build and compile the same shaders on every seek.
   */
  public disposeAfterDraw(object: { dispose: () => void }): void {
    this.#disposeAfterDraw.push(object);
    this.queueAnimationFrame();
  }

  #disposeReplaced(): void {
    for (const object of this.#disposeAfterDraw) {
      object.dispose();
    }
    this.#disposeAfterDraw.length = 0;
  }

  /**
   * Seeks and updates replace renderables. Selects the one that now shows what was selected, or
   * keeps looking in later frames. Call it before drawing: a lost selection must not dim the scene.
   */
  #followSelection(): void {
    const selection = this.#selectedRenderable;
    if (!selection) {
      return;
    }
    const { renderable, name = renderable.name } = selection;
    if (!this.#selectionLost) {
      if (renderable.name === name && this.#isInScene(renderable)) {
        return;
      }
      deselectObject(renderable);
      this.#selectionLost = true;
      if (!renderable.hasOwnName) {
        this.#selectedRenderable = undefined;
        this.emit("selectedRenderable", undefined, this);
        return;
      }
    }
    const found = this.#findRenderable(name, renderable);
    if (!found) {
      return;
    }
    this.#selectionLost = false;
    this.#selectedRenderable = {
      renderable: found,
      instanceIndex: selection.instanceIndex,
      object: isWithin(selection.object, found) ? selection.object : found,
      name,
    };
    selectObject(found);
    this.emit("selectedRenderable", this.#selectedRenderable, this);
    this.queueAnimationFrame();
  }

  /** The only pickable renderable called `name` of the same kind as `like`, if there is just one */
  #findRenderable(name: string, like: Renderable): Renderable | undefined {
    const matches: Renderable[] = [];
    const visit = (object: THREE.Object3D) => {
      if ((object as Partial<Renderable>).pickable === true) {
        // Picks report the highest pickable object, never one within it
        if (object.name === name && object.constructor === like.constructor) {
          matches.push(object as Renderable);
        }
        return;
      }
      for (const child of object.children) {
        visit(child);
      }
    };
    visit(this.#scene);
    return name !== "" && matches.length === 1 ? matches[0] : undefined;
  }

  /** What is selected, wherever it is shown now */
  public getSelectedRenderable(): PickedRenderable | undefined {
    return this.#selectedRenderable;
  }

  /**
   * Puts what the selected renderable draws now on the selection's layer: images and models add
   * their meshes later. False if there is nothing to light, so that the scene isn't dimmed then.
   */
  #lightSelection(): boolean {
    const renderable = this.#selectedRenderable?.renderable;
    if (!renderable || this.#selectionLost) {
      return false;
    }
    for (let node: THREE.Object3D | null = renderable; node; node = node.parent) {
      if (!node.visible) {
        return false;
      }
    }
    const parts: THREE.Object3D[] = [];
    renderable.traverseVisible((node) => {
      if (node !== renderable && (node.children.length === 0 || "geometry" in node)) {
        parts.push(node);
      }
    });
    if (parts.length === 0) {
      return false;
    }
    selectObject(renderable);
    return true;
  }

  #isInScene(object: THREE.Object3D): boolean {
    let node = object;
    while (node.parent) {
      node = node.parent;
    }
    return node === this.#scene;
  }

  #clearSubscriptionQueues(): void {
    for (const subscriptionMap of [this.topicSubscriptions, this.schemaSubscriptions]) {
      for (const subscriptions of subscriptionMap.values()) {
        for (const subscription of subscriptions) {
          subscription.queue = undefined;
        }
      }
    }
  }

  #addSceneExtension(extension: SceneExtension): void {
    if (this.sceneExtensions.has(extension.extensionId)) {
      throw new Error(`Attempted to add duplicate extensionId "${extension.extensionId}"`);
    }
    this.sceneExtensions.set(extension.extensionId, extension);
    this.#scene.add(extension);
  }

  public updateConfig(
    updateHandler: (draft: RendererConfig) => void,
    options?: { isAutomatic?: boolean },
  ): void {
    this.config = produce(this.config, updateHandler);
    this.emit("configChange", this, options);
  }

  #addTransformSubscriptions(): void {
    // Internal handlers for TF messages to update the transform tree
    const add = <T>(schemaNames: Set<string>, handler: (event: MessageEvent<T>) => void) => {
      this.#addSchemaSubscriptions(schemaNames, {
        handler,
        shouldSubscribe: () => true,
        preload: true,
      });
    };
    add(FRAME_TRANSFORM_DATATYPES, this.#handleFrameTransform);
    add(FRAME_TRANSFORMS_DATATYPES, this.#handleFrameTransforms);
    add(TF_DATATYPES, this.#handleTFMessage);
    add(TRANSFORM_STAMPED_DATATYPES, this.#handleTransformStamped);
  }

  // eslint-disable-next-line @digitalis/no-boolean-parameters
  readonly #clearTransformTree = (preserveStaticTransforms?: boolean) => {
    // An emptied tree no longer holds the whole history, so it must be read again
    this.transformTree.setComplete(false);
    this.transformTree.clear();
    if (preserveStaticTransforms !== true) {
      this.#staticTransformCache.clear();
    }
    // Listeners (the frame list, the thinned-history alert) must see the empty tree
    this.#transformTreeUpdated();
  };

  // Call on scene extensions to add subscriptions to the renderer
  #addSubscriptionsFromSceneExtensions(filterFn?: (extension: SceneExtension) => boolean): void {
    const filteredExtensions = filterFn
      ? Array.from(this.sceneExtensions.values()).filter(filterFn)
      : this.sceneExtensions.values();
    for (const extension of filteredExtensions) {
      const subscriptions = extension.getSubscriptions();
      for (const subscription of subscriptions) {
        switch (subscription.type) {
          case "schema":
            this.#addSchemaSubscriptions(
              subscription.schemaNames,
              subscription.subscription as RendererSubscription,
            );
            break;
          case "topic":
            this.#addTopicSubscription(
              subscription.topicName,
              subscription.subscription as RendererSubscription,
            );
            break;
        }
      }
    }
  }

  // Clear topic and schema subscriptions and emit change events for both
  #clearSubscriptions(): void {
    this.topicSubscriptions.clear();
    this.schemaSubscriptions.clear();
    this.emit("topicSubscriptionsChanged", this);
    this.emit("schemaSubscriptionsChanged", this);
  }

  #addSchemaSubscriptions<T>(
    schemaNames: Iterable<string>,
    subscription: RendererSubscription<T>,
  ): void {
    for (const schemaName of schemaNames) {
      let handlers = this.schemaSubscriptions.get(schemaName);
      if (!handlers) {
        handlers = [];
        this.schemaSubscriptions.set(schemaName, handlers);
      }
      handlers.push(subscription as RendererSubscription);
    }
    this.emit("schemaSubscriptionsChanged", this);
  }

  #addTopicSubscription<T>(topic: string, subscription: RendererSubscription<T>): void {
    let handlers = this.topicSubscriptions.get(topic);
    if (!handlers) {
      handlers = [];
      this.topicSubscriptions.set(topic, handlers);
    }
    handlers.push(subscription as RendererSubscription);
    this.emit("topicSubscriptionsChanged", this);
  }

  /**
   * Image Only mode disables all subscriptions for non-ImageMode scene extensions and clears all transform subscriptions.
   * This mode should only be enabled in ImageMode when there is no calibration topic selected. Disabling these subscriptions
   * prevents the 3D aspects of the scene from being rendered from an insufficient camera info.
   */
  public enableImageOnlySubscriptionMode = (): void => {
    assert(
      this.#imageModeExtension,
      "Image mode extension should be defined when calling enable Image only mode",
    );
    // Called on every image topic change without a calibration: don't clear again or stack validators
    if (this.#imageOnlySubscriptionMode) {
      return;
    }
    this.clear({
      clearTransforms: true,
      clearImageModeExtension: false,
    });
    this.#clearSubscriptions();
    this.#addSubscriptionsFromSceneExtensions(
      (extension) => extension === this.#imageModeExtension,
    );
    this.settings.addNodeValidator(this.#imageOnlyModeTopicSettingsValidator);
    this.#imageOnlySubscriptionMode = true;
  };

  public disableImageOnlySubscriptionMode = (): void => {
    // Called on every image topic change with a calibration: clearing the transforms again would
    // drop the preloaded history and static transforms of a mode that didn't change
    if (!this.#imageOnlySubscriptionMode) {
      return;
    }
    this.#imageOnlySubscriptionMode = false;
    // .clear() will clean up remaining errors on topics
    this.settings.removeNodeValidator(this.#imageOnlyModeTopicSettingsValidator);
    this.clear({
      clearTransforms: true,
      clearImageModeExtension: false,
    });
    this.#clearSubscriptions();
    this.#addSubscriptionsFromSceneExtensions();
    this.#addTransformSubscriptions();
  };

  /** Adds errors to visible topic nodes when calibration is undefined */
  #imageOnlyModeTopicSettingsValidator = (entry: SettingsTreeEntry, errors: LayerErrors) => {
    const { path, node } = entry;
    const topicName = path[1];
    if (path[0] === "topics" && topicName != undefined) {
      if (node.visible === true) {
        errors.addToTopic(
          topicName,
          "IMAGE_ONLY_TOPIC",
          "Camera calibration information is required to display 3D topics",
        );
      } else {
        errors.removeFromTopic(topicName, "IMAGE_ONLY_TOPIC");
      }
    }
  };

  public addCustomLayerAction(options: {
    layerId: string;
    label: string;
    icon?: SettingsIcon;
    handler: (instanceId: string) => void;
  }): void {
    const handler = options.handler;
    // A unique id is assigned to each action to deduplicate selection events
    // The layerId is used to map selection events back to their handlers
    const instanceId = randomUUID();
    const action: SettingsTreeNodeActionItem = {
      type: "action",
      id: `${options.layerId}-${instanceId}`,
      label: options.label,
      icon: options.icon,
    };
    this.#customLayerActions.set(options.layerId, { action, handler });
    this.#updateTopicsAndCustomLayerSettingsNodes();
  }

  #updateTopicsAndCustomLayerSettingsNodes(): void {
    this.settings.setNodesForKey(RENDERER_ID, [
      this.#getTopicsSettingsEntry(),
      this.#getCustomLayersSettingsEntry(),
    ]);
  }

  #getTopicsSettingsEntry(): SettingsTreeEntry {
    // "Topics" settings tree node
    const topics: SettingsTreeEntry = {
      path: ["topics"],
      node: {
        ...topicsRootNode(this.settings.tree()["topics"]?.children),
        topicQuickFilters:
          this.interfaceMode === "3d" ? buildTopicQuickFilters(this.topics ?? []) : undefined,
        handler: this.#handleTopicsAction,
      },
    };
    return topics;
  }

  #getCustomLayersSettingsEntry(): SettingsTreeEntry {
    const layerCount = Object.keys(this.config.layers).length;
    const customLayers: SettingsTreeEntry = {
      path: ["layers"],
      node: {
        ...customLayersRootNode(
          layerCount,
          Array.from(this.#customLayerActions.values()).map((entry) => entry.action),
        ),
        children: this.settings.tree()["layers"]?.children,
        handler: this.#handleCustomLayersAction,
      },
    };
    return customLayers;
  }

  /** Enable or disable object selection mode */
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  public setPickingEnabled(enabled: boolean): void {
    this.#pickingEnabled = enabled;
    if (!enabled) {
      // Picks still reading back must not report into the new mode, even if it is enabled again
      this.#clickPickRequest++;
      this.#endHover();
      this.setSelectedRenderable(undefined);
    }
  }

  /** The scene canvas is transparent over a map, which draws its own background */
  #clearAlpha(): number {
    return this.sharedMap ? 0 : 1;
  }

  /** Update the color scheme and background color, rebuilding any materials as necessary */
  public setColorScheme(colorScheme: "dark" | "light", backgroundColor: string | undefined): void {
    this.colorScheme = colorScheme;

    const bgColor = backgroundColor
      ? stringToRgb(tempColor, backgroundColor).convertSRGBToLinear()
      : undefined;

    for (const extension of this.sceneExtensions.values()) {
      extension.setColorScheme(colorScheme, bgColor);
    }

    const backdrop = colorScheme === "dark" ? DARK_BACKDROP : LIGHT_BACKDROP;
    const outline = colorScheme === "dark" ? DARK_OUTLINE : LIGHT_OUTLINE;
    this.gl.setClearColor(bgColor ?? backdrop, this.#clearAlpha());
    this.outlineMaterial.color.set(outline);
    this.outlineMaterial.needsUpdate = true;
    this.instancedOutlineMaterial.color.set(outline);
    this.instancedOutlineMaterial.needsUpdate = true;
    this.#selectionBackdrop.setColor(backdrop, 0.8);
  }

  public updateSceneRenderSettings(): void {
    const mainLightMode = this.config.scene.mainLightMode ?? "fixed";
    const dirIntensity =
      this.config.scene.directionalLightIntensity ?? DEFAULT_DIRECTIONAL_LIGHT_INTENSITY;

    if (mainLightMode === "headlight") {
      if (this.#dirLight.parent != undefined) {
        this.#dirLight.removeFromParent();
      }
      this.#headLight.intensity = dirIntensity;
    } else {
      if (this.#headLight.parent != undefined) {
        this.#headLight.removeFromParent();
        this.#headLight.target.removeFromParent();
      }

      if (this.#dirLight.parent !== this.#scene) {
        this.#scene.add(this.#dirLight);
      }
      this.#dirLight.intensity = dirIntensity;
    }

    this.#hemiLight.intensity =
      this.config.scene.hemisphereLightIntensity ?? DEFAULT_HEMISPHERE_LIGHT_INTENSITY;
  }

  #modelUpAxes(): UpAxes {
    const { ignoreColladaUpAxis = DEFAULT_IGNORE_COLLADA_UP_AXIS, meshUpAxis } = this.config.scene;
    return { ignoreColladaUpAxis, meshUpAxis };
  }

  /** Turns the models in the scene to match the up axis settings */
  public updateModelUpAxes(): void {
    this.modelCache.setUpAxes(this.#modelUpAxes());
    this.modelCache.applyUpAxes(this.#scene);
    this.queueAnimationFrame();
  }

  /** Attach the headlight to the active camera each frame (Perspective vs Orthographic can swap). */
  #syncMainLightToCamera(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): void {
    if ((this.config.scene.mainLightMode ?? "fixed") !== "headlight") {
      return;
    }
    if (this.#headLight.parent !== camera) {
      this.#headLight.removeFromParent();
      this.#headLight.target.removeFromParent();
      camera.add(this.#headLight);
      camera.add(this.#headLight.target);
      this.#headLight.position.set(0, 0, 0);
      this.#headLight.target.position.set(0, 0, -1);
    }
  }

  /** Update the list of topics and rebuild all settings nodes when the identity
   * of the topics list changes */
  public setTopics(topics: ReadonlyArray<Topic> | undefined): void {
    if (this.topics === topics) {
      return;
    }
    this.topics = topics;

    // Rebuild topicsByName
    this.topicsByName = topics ? new Map(topics.map((topic) => [topic.name, topic])) : undefined;

    if (this.interfaceMode === "3d") {
      this.#updateTopicsAndCustomLayerSettingsNodes();
    }
    this.emit("topicsChanged", this);

    // Rebuild the settings nodes for all scene extensions
    this.updateAllSettingsNodes();
  }

  public setParameters(parameters: Immutable<Map<string, ParameterValue>> | undefined): void {
    const changed = this.parameters !== parameters;
    this.parameters = parameters as ReadonlyMap<string, ParameterValue> | undefined;
    if (changed) {
      this.emit("parametersChange", this.parameters, this);
    }
  }

  // eslint-disable-next-line @digitalis/no-boolean-parameters
  public setFilterPointsOnGpu(isOn: boolean): void {
    if (this.filterPointsOnGpu !== isOn) {
      this.filterPointsOnGpu = isOn;
      this.emit("filterModeChange", this);
    }
  }

  public setVariables(variables: ReadonlyMap<string, VariableValue>): void {
    if (this.variables !== variables) {
      this.variables = variables;
      this.emit("variablesChange", variables, this);
    }
  }

  public updateCustomLayersCount(): void {
    const layerCount = Object.keys(this.config.layers).length;
    const label = `Custom Layers${layerCount > 0 ? ` (${layerCount})` : ""}`;
    this.settings.setLabel(["layers"], label);
  }

  public setCameraState(cameraState: CameraState): void {
    this.cameraHandler.setCameraState(cameraState);
  }

  public getCameraState(): CameraState | undefined {
    return this.cameraHandler.getCameraState();
  }

  public getCameraDistance(): number | undefined {
    return this.cameraHandler.getCameraDistance();
  }

  /** Bounds of the visible topic geometry, excluding map tiles, grids, and transform helpers. */
  #visibleDataBounds(): THREE.Box3 {
    const bounds = new THREE.Box3();
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const extension of this.sceneExtensions.values()) {
      if (!extension.visible) {
        continue;
      }
      extension.updateWorldMatrix(true, true);
      for (const renderable of extension.renderables.values()) {
        if (renderable.userData.settingsPath[0] !== "topics") {
          continue;
        }
        renderable.traverseVisible((object) => {
          if (object.userData.picking === false) {
            return;
          }
          // Objects drawn from their own buffers (point sets, per-scan poses) report their bounds
          const computeBounds = object.userData.computeBounds as
            | ((box: THREE.Box3) => void)
            | undefined;
          if (
            computeBounds ||
            object instanceof THREE.Mesh ||
            object instanceof THREE.Points ||
            object instanceof THREE.Line
          ) {
            if (computeBounds) {
              box.makeEmpty();
              computeBounds(box);
            } else if (object instanceof THREE.InstancedMesh) {
              object.computeBoundingBox();
              box.copy(object.boundingBox!);
            } else {
              const geometry = (object as THREE.Mesh).geometry;
              // Bound only the active range of reused buffers, skipping NaN points (e.g. in clouds)
              const expand = (name: string, from: number, to: number) => {
                const attribute = geometry.attributes[name];
                if (!attribute) {
                  return;
                }
                for (let i = from; i < Math.min(to, attribute.count); i++) {
                  point.fromBufferAttribute(attribute, i);
                  if (Number.isFinite(point.x + point.y + point.z)) {
                    box.expandByPoint(point);
                  }
                }
              };
              box.makeEmpty();
              if (geometry instanceof LineSegmentsGeometry) {
                expand("instanceStart", 0, geometry.instanceCount);
                expand("instanceEnd", 0, geometry.instanceCount);
              } else if (geometry instanceof DynamicBufferGeometry) {
                const { start, count } = geometry.drawRange;
                expand("position", start, start + count);
              } else if (geometry instanceof THREE.InstancedBufferGeometry) {
                // Point cloud cubes: the shader offsets a unit cube by each instance position
                expand("instancePosition", 0, geometry.instanceCount);
              } else {
                // Dynamic renderables do not consistently invalidate cached bounds.
                geometry.computeBoundingBox();
                box.copy(geometry.boundingBox!);
              }
            }
            box.applyMatrix4(object.matrixWorld);
            if ([...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite)) {
              bounds.union(box);
            }
          }
        });
      }
    }
    return bounds;
  }

  /** `state` moved and pointed so that the camera sees all of `bounds`. */
  #cameraStateFor(bounds: THREE.Box3, state: CameraState): CameraState | undefined {
    if (bounds.isEmpty()) {
      return undefined;
    }
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const camera = this.cameraHandler.getActiveCamera();
    camera.parent?.worldToLocal(sphere.center);
    const { width, height } = this.input.canvasSize;
    const aspect = width > 0 && height > 0 ? width / height : 1;
    const halfFov = THREE.MathUtils.degToRad(state.fovy / 2);
    const angle = Math.min(halfFov, Math.atan(Math.tan(halfFov) * aspect));
    const radius = Math.max(sphere.radius, 0.5) * 1.1;
    const distance = state.perspective
      ? radius / Math.sin(angle)
      : (2 * radius) / Math.min(1, aspect);
    if (!Number.isFinite(distance) || distance <= 0) {
      return undefined;
    }
    return {
      ...state,
      targetOffset: sphere.center.toArray(),
      distance,
      // Keep the far side of the fitted data inside the clipping range
      // (an orthographic camera sits at z = far / 2 and sees z in [-far / 2, far / 2 - near])
      far: Math.max(
        state.far,
        state.perspective
          ? (distance + radius) * 1.1
          : 2 * (state.near + Math.abs(sphere.center.z) + radius),
      ),
    };
  }

  /** Fit the data on screen (see #visibleDataBounds). */
  public zoomToData(): void {
    const state = this.getCameraState();
    const cameraState = state && this.#cameraStateFor(this.#visibleDataBounds(), state);
    if (!cameraState) {
      return;
    }
    this.updateConfig((draft) => {
      draft.cameraState = cameraState;
    });
    this.setCameraState(cameraState);
    this.emit("cameraMove", this);
    // The move ends here for everyone but the eye: nothing left to save while the view travels
    this.cameraHandler.commitPendingCameraState();
    this.glideCameraFrom(state);
    this.queueAnimationFrame();
  }

  /**
   * The default view suits a vehicle in the open. While a view nobody picked yet shows its first
   * data, move closer to something small, such as a robot arm. Never away: far points of a scan
   * would make the robot tiny. The frame axes shrink with it, or they would cover what is small.
   */
  #frameFirstView(): void {
    const view = this.#firstView;
    if (!view) {
      return;
    }
    const now = performance.now();
    if (
      now > view.until ||
      // A synced camera belongs to other panels too
      this.config.scene.syncCamera === true ||
      !_.isEqual(this.config.cameraState, view.state)
    ) {
      this.#firstView = undefined;
      return;
    }
    if (now < view.nextCheck) {
      return;
    }
    let bounds = this.#visibleDataBounds();
    if (bounds.isEmpty()) {
      bounds = this.#frameBounds();
    }
    if (bounds.isEmpty()) {
      return;
    }
    if (view.until === Infinity) {
      view.until = now + FIRST_VIEW_SETTLE_MS;
    }
    view.nextCheck = now + FIRST_VIEW_CHECK_MS;
    const fitted = this.#cameraStateFor(bounds, view.initial);
    const cameraState = fitted && fitted.distance < view.initial.distance ? fitted : view.initial;
    if (_.isEqual(cameraState, view.state)) {
      return;
    }
    view.state = cameraState;
    // Less than the view, to stay visible next to something small
    const scalesAxes = this.config.scene.transforms?.axisSize === view.axisScale;
    const axisScale = _.round(Math.sqrt(cameraState.distance / view.initial.distance), 2);
    this.updateConfig(
      (draft) => {
        draft.cameraState = cameraState;
        if (scalesAxes) {
          (draft.scene.transforms ??= {}).axisSize = axisScale;
        }
      },
      { isAutomatic: true },
    );
    if (scalesAxes) {
      view.axisScale = axisScale;
      this.#frameAxes()?.setAxisScale(axisScale);
    }
    this.setCameraState(cameraState);
    this.queueAnimationFrame();
  }

  #frameAxes(): FrameAxes | undefined {
    // FrameAxes.extensionId; a type-only import keeps the scene extensions out of this module
    return this.sceneExtensions.get("foxglove.FrameAxes") as FrameAxes | undefined;
  }

  /** Bounds of the origins of the visible frames. */
  #frameBounds(): THREE.Box3 {
    const bounds = new THREE.Box3();
    for (const axis of this.#frameAxes()?.renderables.values() ?? []) {
      if (axis.visible) {
        axis.updateWorldMatrix(true, false);
        bounds.expandByPoint(new THREE.Vector3().setFromMatrixPosition(axis.matrixWorld));
      }
    }
    return bounds;
  }

  /**
   * After the camera jumped to the state in the config, show how it got there from `from`. Turning
   * and tilting are not part of it. Moving the camera, or another change to it, ends the glide.
   */
  public glideCameraFrom(from: CameraState): void {
    const to = this.config.cameraState;
    const reducedMotion =
      typeof this.ownerWindow.matchMedia !== "function" ||
      this.ownerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (this.interfaceMode !== "3d" || reducedMotion || from.perspective !== to.perspective) {
      return;
    }
    this.#cameraGlide = { from, to, startTime: undefined };
    this.queueAnimationFrame();
  }

  #stepCameraGlide(time: number): void {
    const glide = this.#cameraGlide;
    if (!glide) {
      return;
    }
    if (!_.isEqual(this.config.cameraState, glide.to)) {
      this.#cameraGlide = undefined;
      this.setCameraState(this.config.cameraState);
      return;
    }
    glide.startTime ??= time;
    const progress = (time - glide.startTime) / duration.slow;
    this.setCameraState(cameraOnTheWay(glide.from, glide.to, progress));
    if (progress >= 1) {
      this.#cameraGlide = undefined;
    } else {
      this.queueAnimationFrame();
    }
  }

  /** The Image panel's image, undefined in the 3D panel */
  public getImageMode(): ImageMode | undefined {
    return this.#imageModeExtension;
  }

  public canResetView(): boolean {
    return this.#imageModeExtension?.hasModifiedView() ?? false;
  }

  public resetView(): void {
    this.#imageModeExtension?.resetViewModifications();
    this.queueAnimationFrame();
  }

  /**
   * Records how `objects` are placed from the next frame on, for tracePlacement; none stops it.
   * Their ancestors are included: some objects are placed by a parent.
   */
  public inspectPlacement(...objects: THREE.Object3D[]): void {
    this.#placementRecording?.stop();
    this.#placementRecording = objects.length > 0 ? recordPlacement(...objects) : undefined;
    if (objects.length > 0) {
      this.queueAnimationFrame();
    }
  }

  public setSelectedRenderable(selection: PickedRenderable | undefined): void {
    if (this.#selectedRenderable === selection) {
      return;
    }

    const prevSelected = this.#selectedRenderable;
    if (prevSelected) {
      // Deselect the previously selected renderable
      deselectObject(prevSelected.renderable);
      log.debug(`Deselected ${prevSelected.renderable.id} (${prevSelected.renderable.name})`);
    }

    this.#selectedRenderable = selection;
    this.#selectionLost = false;

    if (selection) {
      // Select the newly selected renderable
      selectObject(selection.renderable);
      log.debug(
        `Selected ${selection.renderable.id} (${selection.renderable.name}) (instance=${selection.instanceIndex})`,
        selection.renderable,
      );
    }

    this.emit("selectedRenderable", selection, this);

    if (!this.debugPicking) {
      this.animationFrame();
    }
  }

  private queueByKey(
    groups: Map<string, MessageEvent[]>,
    subscriptions: Map<string, RendererSubscription[]>,
  ): void {
    for (const [key, messageEvents] of groups) {
      const subs = subscriptions.get(key);
      if (!subs) {
        continue;
      }

      for (const sub of subs) {
        sub.queue ??= [];
        sub.queue.push(...messageEvents);
      }
    }
  }

  /** Reads the message of an older scan again; undefined if the source can't, or it isn't sure */
  public async readScan(
    topic: string,
    { receiveTime, recordId }: { receiveTime: bigint; recordId?: string },
  ): Promise<MessageEvent | undefined> {
    const events: readonly (MessageEvent & { recordId?: string })[] =
      (await this.readMessagesAt?.(topic, receiveTime)) ?? [];
    return recordId == undefined
      ? events.length === 1
        ? events[0]
        : undefined
      : events.find((event) => event.recordId === recordId);
  }

  /**
   * Batch version of addMessageEvent that processes multiple messages more efficiently
   * by grouping them by topic/schema before queueing
   */
  public addMessageEventBatch(messageEvents: readonly MessageEvent[]): void {
    for (const messageEvent of messageEvents) {
      this.#addCoordinateFrames(messageEvent.message);
    }

    // Group messages by topic and schema for efficient batching
    const synchronized = this.#synchronize(messageEvents);
    this.queueByKey(
      Map.groupBy(synchronized, (msg) => msg.topic),
      this.topicSubscriptions,
    );
    this.queueByKey(
      Map.groupBy(synchronized, (msg) => msg.schemaName),
      this.schemaSubscriptions,
    );
  }

  public addMessageEvent(messageEvent: Readonly<MessageEvent>): void {
    this.#addCoordinateFrames(messageEvent.message);
    for (const event of this.#synchronize([messageEvent])) {
      queueMessage(event, this.topicSubscriptions.get(event.topic));
      queueMessage(event, this.schemaSubscriptions.get(event.schemaName));
    }
  }

  /** Extract coordinate frame IDs from an incoming message */
  #addCoordinateFrames(message: unknown): void {
    const maybeHasHeader = message as DeepPartial<{ header: Header }>;
    const maybeHasMarkers = message as DeepPartial<MarkerArray>;
    const maybeHasEntities = message as DeepPartial<SceneUpdate>;
    const maybeHasFrameId = message as DeepPartial<Header>;

    if (maybeHasHeader.header) {
      // If this message has a Header, scrape the frame_id from it
      const frameId = maybeHasHeader.header.frame_id ?? "";
      this.addCoordinateFrame(frameId);
    } else if (Array.isArray(maybeHasMarkers.markers)) {
      // If this message has an array called markers, scrape frame_id from all markers
      for (const marker of maybeHasMarkers.markers) {
        if (marker) {
          const frameId = marker.header?.frame_id ?? "";
          this.addCoordinateFrame(frameId);
        }
      }
    } else if (Array.isArray(maybeHasEntities.entities)) {
      // If this message has an array called entities, scrape frame_id from all entities
      for (const entity of maybeHasEntities.entities) {
        if (entity) {
          const frameId = entity.frame_id ?? "";
          this.addCoordinateFrame(frameId);
        }
      }
    } else if (typeof maybeHasFrameId.frame_id === "string") {
      // If this message has a top-level frame_id, scrape it
      this.addCoordinateFrame(maybeHasFrameId.frame_id);
    }
  }

  /** Passes messages through `#timestampSync`, keeping its topics and HUD notice current. */
  #synchronize(messageEvents: readonly MessageEvent[]): readonly MessageEvent[] {
    if (
      this.#timestampSyncInputs[0] !== this.config ||
      this.#timestampSyncInputs[1] !== this.topicsByName
    ) {
      this.#timestampSyncInputs = [this.config, this.topicsByName];
      this.#timestampSync.setTopics(this.#syncedTopics());
    }
    const result = this.#timestampSync.filter(messageEvents);
    // It holds back scans that a read of the history shows
    this.hasSkippedMessages ||= this.config.synchronize === true;
    this.hud.displayIfTrue(this.#timestampSync.isWaiting(), WAITING_FOR_TIMESTAMP_SYNC_HUD_ITEM);
    return result;
  }

  /**
   * Visible topics of the data source marked "Sync" while timestamp sync is on. Hidden or missing
   * topics would never match, and transforms are never held back.
   */
  #syncedTopics(): Set<string> {
    const topics = new Set<string>();
    if (this.config.synchronize !== true) {
      return topics;
    }
    for (const [topic, settings] of Object.entries(this.config.topics)) {
      const schemaName = this.topicsByName?.get(topic)?.schemaName;
      if (
        this.config.syncedTopics?.[topic] === true &&
        settings?.visible === true &&
        schemaName != undefined &&
        !TRANSFORM_SCHEMAS.some((schemas) => schemas.has(schemaName))
      ) {
        topics.add(topic);
      }
    }
    return topics;
  }

  /** Adds the "Sync" switch to topic layers while timestamp sync is on (not robot models). */
  #addSyncField = (key: string, entry: SettingsTreeEntry): SettingsTreeEntry => {
    const [root, topic] = entry.path;
    if (
      this.config.synchronize !== true ||
      root !== "topics" ||
      topic == undefined ||
      entry.path.length !== 2 ||
      key === Urdfs.extensionId
    ) {
      return entry;
    }
    return {
      ...entry,
      node: {
        ...entry.node,
        fields: {
          ...entry.node.fields,
          sync: {
            label: i18next.t("threeDee:syncTopic"),
            help: i18next.t("threeDee:syncTopicHelp"),
            input: "boolean",
            value: this.config.syncedTopics?.[topic] ?? false,
          },
        },
      },
    };
  };

  /** Rebuilds every extension's settings nodes, e.g. after a panel-wide setting changes them. */
  public updateAllSettingsNodes(): void {
    for (const extension of this.sceneExtensions.values()) {
      this.settings.setNodesForKey(extension.extensionId, extension.settingsNodes());
    }
  }

  /** Match the behavior of `tf::Transformer` by stripping leading slashes from
   * frame_ids. This preserves compatibility with earlier versions of ROS while
   * not breaking any current versions where:
   * > tf2 does not accept frame_ids starting with "/"
   * Source: <http://wiki.ros.org/tf2/Migration#tf_prefix_backwards_compatibility>
   */
  public normalizeFrameId(frameId: string): string {
    if (!this.ros || !frameId.startsWith("/")) {
      return frameId;
    }
    return frameId.slice(1);
  }

  public addCoordinateFrame(frameId: string): void {
    const normalizedFrameId = this.normalizeFrameId(frameId);
    if (!this.transformTree.hasFrame(normalizedFrameId)) {
      this.transformTree.getOrCreateFrame(normalizedFrameId);
      this.#transformTreeUpdated();
    }
  }

  #transformTreeUpdated(): void {
    if (this.#transformTreeBatchDepth > 0) {
      this.#transformTreeDirty = true;
      return;
    }
    this.coordinateFrameList = this.transformTree.frameList();
    this.emit("transformTreeUpdated", this);
  }

  /**
   * Runs `fn` and announces transform tree changes once afterwards. Every listener rebuilds
   * settings trees and frameList() sorts all frames, so per-transform updates are O(n²) for
   * bursts like re-adding all static transforms after a seek.
   */
  #batchTransformTreeUpdates(fn: () => void): void {
    this.#transformTreeBatchDepth++;
    try {
      fn();
    } finally {
      this.#transformTreeBatchDepth--;
      if (this.#transformTreeBatchDepth === 0 && this.#transformTreeDirty) {
        this.#transformTreeDirty = false;
        this.#transformTreeUpdated();
      }
    }
  }

  /** Add one transform to the tree (frame ids already normalized), reporting failures in settings */
  #addStampedTransform(
    parentId: string,
    childId: string,
    timestamp: Time,
    transform: { translation: Vector3; rotation: Quaternion },
    options: { isStatic: boolean; receiveTime: bigint; topic: string },
  ): void {
    try {
      const stamp = toNanoSec(timestamp);
      const t = transform.translation;
      const q = transform.rotation;

      const result = this.addTransform(
        parentId,
        childId,
        stamp,
        t,
        q,
        undefined,
        options.receiveTime,
      );

      // On the parent node too: a frame whose first transform is invalid has no node of its own
      const invalidId = `${INVALID_TRANSFORM}:${childId}`;
      if (result === AddTransformResult.INVALID) {
        this.settings.errors.add(
          ["transforms"],
          invalidId,
          `Invalid transform for frame "${childId}" on topic "${options.topic}": translation must be finite and rotation a finite, non-zero quaternion. Transform message dropped.`,
        );
      } else {
        this.settings.errors.remove(["transforms"], invalidId);
      }

      if (options.isStatic && isAddedTransform(result)) {
        const cached: StaticTransform = {
          topic: options.topic,
          parentFrameId: parentId,
          childFrameId: childId,
          stamp,
          translation: t,
          rotation: q,
        };
        const into = this.#ingestingInto;
        if (into) {
          const pending = this.#earlierStatics.get(into) ?? [];
          pending.push(cached);
          this.#earlierStatics.set(into, pending);
        } else {
          this.#staticTransformCache.set(childId, cached);
        }
      }
    } catch (e: unknown) {
      const err = toError(e);
      this.settings.errors.add(
        ["transforms"],
        ADD_TRANSFORM_ERROR,
        `Error adding transform for frame ${childId}: ${err.message}`,
      );
    }
  }

  // Create a new transform and add it to the renderer's TransformTree
  public addTransform(
    parentFrameId: string,
    childFrameId: string,
    stamp: bigint,
    translation: Vector3,
    rotation: Quaternion,
    errorSettingsPath?: string[],
    /** Playback time the transform was received at, if it came from a message */
    receiveTime?: bigint,
  ): AddTransformResult {
    const t = translation;
    const q = rotation;

    if (!isValidTransform(t, q)) {
      const message = `Invalid transform for frame "${childFrameId}" (parent "${parentFrameId}"): translation must be finite and rotation a finite, non-zero quaternion. Transform message dropped.`;
      this.settings.errors.add(["transforms", `frame:${childFrameId}`], INVALID_TRANSFORM, message);
      if (errorSettingsPath) {
        this.settings.errors.add(errorSettingsPath, INVALID_TRANSFORM, message);
      }
      return AddTransformResult.INVALID;
    }
    this.settings.errors.remove(["transforms", `frame:${childFrameId}`], INVALID_TRANSFORM);
    if (errorSettingsPath) {
      this.settings.errors.remove(errorSettingsPath, INVALID_TRANSFORM);
    }

    tempVec3[0] = t.x;
    tempVec3[1] = t.y;
    tempVec3[2] = t.z;

    tempQuat[0] = q.x;
    tempQuat[1] = q.y;
    tempQuat[2] = q.z;
    tempQuat[3] = q.w;

    tempTransform.setPositionRotation(tempVec3, tempQuat);
    const decimations = this.transformTree.decimations;
    const status = this.transformTree.addTransform(
      childFrameId,
      parentFrameId,
      stamp,
      tempTransform,
      receiveTime,
    );

    // Thinning to fit the sample budget is announced too, so the panel can say so
    if (status === AddTransformResult.UPDATED || this.transformTree.decimations !== decimations) {
      this.#transformTreeUpdated();
    }
    if (status !== AddTransformResult.CYCLE_DETECTED) {
      this.#touchedFrameIds?.add(childFrameId);
    }

    if (status === AddTransformResult.CYCLE_DETECTED) {
      this.#reportCycle(parentFrameId, childFrameId);
      if (errorSettingsPath) {
        this.settings.errors.add(
          errorSettingsPath,
          CYCLE_DETECTED,
          `Attempted to add cyclical transform: Frame "${parentFrameId}" cannot be the parent of frame "${childFrameId}". Transform message dropped.`,
        );
      }
    }

    return status;
  }

  public removeTransform(childFrameId: string, parentFrameId: string, stamp: bigint): void {
    const prevVersion = this.transformTree.version;
    this.transformTree.removeTransform(childFrameId, parentFrameId, stamp);
    if (this.transformTree.version !== prevVersion) {
      this.#transformTreeUpdated();
    }
  }

  // Callback handlers

  /** `time` is the animation frame's timestamp when the browser calls this from one. */
  public animationFrame = (time?: number): void => {
    if (this.#disposed) {
      return;
    }
    // Panels drawing in the same display frame (e.g. a 3D and an Image panel on one message)
    // share its budget: past it, the rest draw first in the next frame
    if (time != undefined) {
      if (time !== drawFrame.time) {
        drawFrame.time = time;
        drawFrame.spentMs = 0;
      } else if (drawFrame.spentMs > FRAME_DRAW_BUDGET_MS) {
        this.#animationFrame = undefined;
        this.queueAnimationFrame();
        return;
      }
    }
    const drawStart = performance.now();
    const interval =
      time != undefined && this.#lastFrameTime != undefined ? time - this.#lastFrameTime : Infinity;
    this.#lastFrameTime = time;
    this.#estimateRefresh(interval);
    // Cancel any requestAnimationFrame (rAF) that `queueAnimationFrame()` scheduled. When this runs synchronously (e.g. a
    // seek's `handleSeek`/`clear` queued a frame and the render-if-requested effect then calls us
    // directly in the same tick) the queued rAF would otherwise fire on the next tick and paint a
    // redundant second frame.
    if (this.#animationFrame != undefined) {
      this.ownerWindow.cancelAnimationFrame(this.#animationFrame);
      this.#animationFrame = undefined;
    }
    if (!this.#rendering) {
      try {
        this.#stepCameraGlide(time ?? performance.now());
        if (this.#frameHandler(this.currentTime)) {
          this.#frameFirstView();
          this.#measureMotionFrame(interval);
        }
      } finally {
        // A throwing frame must not block every later one
        this.#rendering = false;
      }
    }
    if (time != undefined) {
      drawFrame.spentMs += performance.now() - drawStart;
    }
  };

  public queueAnimationFrame(): void {
    if (this.#disposed) {
      return;
    }
    this.#animationFrame ??= this.ownerWindow.requestAnimationFrame(this.animationFrame);
  }

  public async settleVideoDecodes(): Promise<void> {
    await Promise.all(
      Array.from(this.sceneExtensions.values(), async (ext) => {
        await ext.settleVideoDecodes();
      }),
    );
  }

  public setFollowFrameId(frameId: string | undefined): void {
    if (this.followFrameId !== frameId) {
      log.debug(`Setting followFrameId to ${frameId}`);
    }
    this.followFrameId = frameId;
  }

  public async fetchAsset(
    uri: string,
    options?: Parameters<BuiltinPanelExtensionContext["unstable_fetchAsset"]>[1],
  ): Promise<Asset> {
    return await this.#fetchAsset(uri, options);
  }

  /** Returns whether it drew */
  #frameHandler = (currentTime: bigint): boolean => {
    const { totals } = this.#drawStats;
    const frameStart = totals ? performance.now() : 0;
    this.#rendering = true;
    this.setCurrentTime(currentTime);
    this.#batchTransformTreeUpdates(() => {
      this.#handleSubscriptionQueues();
    });
    this.#updateFrameErrors();
    this.#updateFixedFrameId();

    // A hidden tab shows nothing, but live data keeps driving frames: keep the scene state current
    // and skip the GPU work. #onVisibilityChange repaints when the tab is shown again. An empty
    // canvas (e.g. collapsed while another panel is fullscreen) has no swapchain texture to draw to.
    const bufferSize = this.gl.getDrawingBufferSize(tempVec2);
    const draw =
      this.#gpuReady &&
      this.#canvas.ownerDocument.visibilityState !== "hidden" &&
      bufferSize.width > 0 &&
      bufferSize.height > 0;
    this.emit("startFrame", currentTime, this);

    const camera = this.cameraHandler.getActiveCamera();
    this.#syncMainLightToCamera(camera);
    camera.layers.set(LAYER_DEFAULT);

    // use the FALLBACK_FRAME_ID if renderFrame is undefined and there are no options for transforms
    const renderFrameId =
      this.followFrameId && this.transformTree.frame(this.followFrameId)
        ? this.followFrameId
        : CoordinateFrame.FALLBACK_FRAME_ID;
    const fixedFrameId = this.fixedFrameId ?? CoordinateFrame.FALLBACK_FRAME_ID;

    this.#placementRecording?.clear();
    for (const sceneExtension of this.sceneExtensions.values()) {
      sceneExtension.startFrame(currentTime, renderFrameId, fixedFrameId);
    }

    this.#followSelection();

    if (draw) {
      // Only the draw's own cost shrinks with the resolution, not the scene updates before it
      this.#sceneDrawStart = performance.now();
      const drawFrameScene = () => {
        if (this.sharedMap) {
          this.sharedMap.render(renderFrameId, fixedFrameId);
        } else {
          this.#drawScene();
        }
      };
      if (totals) {
        this.#drawTimed(drawFrameScene);
      } else {
        drawFrameScene();
      }
    }

    this.#disposeReplaced();

    this.emit("endFrame", currentTime, this);
    if (totals && draw) {
      totals.draws++;
      totals.cpuMs += performance.now() - frameStart;
      totals.drawCalls = this.gl.info.render.drawCalls;
      totals.triangles = this.gl.info.render.triangles;
      if (this.#measuringGpu && totals.gpuMs == undefined && !this.#gpuTimeMissing) {
        // A panel at rest has no other frames, which read the GPU time back
        this.queueAnimationFrame();
      }
    }
    this.gl.info.reset();
    return draw;
  };

  #drawScene = (): void => {
    // A map may draw its layer before the GPU is ready; that frame shows only the map
    if (!this.#gpuReady) {
      return;
    }
    // Clear on every draw, not once per frame: a map also draws the scene on its own repaints (tile
    // loads, label fades), and without a clear each one blends transparent objects over the last.
    this.gl.clear();
    this.#advanceNodeFrame();
    const camera = this.cameraHandler.getActiveCamera();
    camera.layers.set(LAYER_DEFAULT);
    // The raster reads world matrices before render() would refresh them; stale ones draw points a
    // frame behind the meshes when their frame or the camera moves
    this.#scene.updateMatrixWorld();
    if (camera.parent == undefined) {
      camera.updateMatrixWorld();
    }
    this.pointRaster.skipped.clear();
    this.pointRaster.prepare(camera);
    this.gl.render(this.#scene, camera);

    if (this.#lightSelection()) {
      this.gl.render(this.#selectionBackdropScene, camera);
      this.gl.clearDepth();
      camera.layers.set(LAYER_SELECTED);
      this.pointRaster.prepare(camera);
      this.gl.render(this.#scene, camera);
    }
    this.#reportSkippedPoints();
  };

  /** Settings errors on the layers whose points the raster couldn't draw this frame */
  #reportSkippedPoints(): void {
    const skipped = this.pointRaster.skipped;
    if (skipped.size === 0 && this.#skippedPointPaths.size === 0) {
      return;
    }
    const current = new Map<string, Path>();
    for (const [points, reason] of skipped) {
      const path = settingsPathOf(points);
      if (!path) {
        continue;
      }
      const key = path.join("\n");
      current.set(key, path);
      // A no-op while unchanged; re-adds it after something cleared the layer's errors
      this.settings.errors.add(
        path,
        POINTS_NOT_DRAWN,
        reason === "tooLarge"
          ? "Too many points to draw at once on this GPU; reduce the decay time or point count"
          : `Only ${MAX_POINT_SETS} point layers can be drawn at once; hide some to show this one`,
      );
    }
    for (const [key, path] of this.#skippedPointPaths) {
      if (!current.has(key)) {
        this.settings.errors.remove(path, POINTS_NOT_DRAWN);
      }
    }
    this.#skippedPointPaths = current;
  }

  /** iterates through all subscription message queues, processes them, and calls their handler for each message in the frame */
  #handleSubscriptionQueues(): void {
    const errorByTopic = new Map<string, string | undefined>();
    // Topics before schemas
    for (const subscriptionMap of [this.topicSubscriptions, this.schemaSubscriptions]) {
      for (const subscriptions of subscriptionMap.values()) {
        for (const subscription of subscriptions) {
          if (!subscription.queue) {
            continue;
          }
          const { queue, filterQueue } = subscription;
          const processedQueue = filterQueue ? filterQueue(queue) : queue;
          subscription.queue = undefined;
          for (const messageEvent of processedQueue) {
            const { topic } = messageEvent;
            try {
              subscription.handler(messageEvent);
              errorByTopic.set(topic, errorByTopic.get(topic));
            } catch (error: unknown) {
              // One broken message must not take the other topics and the frame with it
              errorByTopic.set(topic, `Can't show this message: ${toError(error).message}`);
            }
          }
        }
      }
    }
    for (const [topic, message] of errorByTopic) {
      if (message != undefined) {
        this.settings.errors.addToTopic(topic, UNREADABLE_MESSAGE, message);
      } else {
        this.settings.errors.removeFromTopic(topic, UNREADABLE_MESSAGE);
      }
    }
  }

  #updateFixedFrameId(): void {
    const frame =
      this.followFrameId != undefined ? this.transformTree.frame(this.followFrameId) : undefined;

    if (frame == undefined) {
      this.fixedFrameId = undefined;
      this.settings.errors.remove(FIXED_FRAME_PATH, FIXED_FRAME_NOT_CONNECTED);
      return;
    }
    const root = frame.root();
    const chosenId = this.config.fixedFrame;
    const chosen = chosenId != undefined ? this.transformTree.frame(chosenId) : undefined;
    // A chosen frame outside the display frame's tree cannot anchor the scene: use the root
    const fixedFrameId = chosen?.root() === root ? chosen.id : root.id;
    if (chosenId == undefined || fixedFrameId === chosenId) {
      this.settings.errors.remove(FIXED_FRAME_PATH, FIXED_FRAME_NOT_CONNECTED);
    } else {
      this.settings.errors.add(
        FIXED_FRAME_PATH,
        FIXED_FRAME_NOT_CONNECTED,
        i18next.t("threeDee:fixedFrameNotConnected", { frameId: chosenId, rootFrameId: root.id }),
      );
    }
    if (this.fixedFrameId !== fixedFrameId) {
      if (this.fixedFrameId == undefined) {
        log.debug(`Setting fixed frame to ${fixedFrameId}`);
      } else {
        log.debug(`Changing fixed frame from "${this.fixedFrameId}" to "${fixedFrameId}"`);
      }
      this.fixedFrameId = fixedFrameId;
    }
  }

  /** Draws at the device pixel ratio, lowered while the camera moves (see MotionResolution) */
  #applyPixelRatio(): void {
    const devicePixelRatio = this.ownerWindow.devicePixelRatio;
    this.#motionResolution.setDevicePixelRatio(devicePixelRatio);
    this.gl.setPixelRatio(devicePixelRatio * this.#motionResolution.scale());
  }

  #onCameraMove = (): void => {
    this.#firstView = undefined;
    this.#cameraGlide = undefined;
    if (this.#motionResolution.move()) {
      this.#applyPixelRatio();
      this.queueAnimationFrame();
    }
    clearTimeout(this.#cameraRestTimer);
    this.#cameraRestTimer = setTimeout(this.#onCameraRest, CAMERA_REST_MS);
  };

  #onCameraRest = (): void => {
    this.#cameraRestTimer = undefined;
    this.#cameraRests++;
    if (this.#motionResolution.rest() && !this.#disposed) {
      this.#applyPixelRatio();
      this.queueAnimationFrame();
    }
  };

  /**
   * Back-to-back animation frames come one refresh apart. The estimate creeps up slowly, so it
   * follows a display that drops its refresh rate (e.g. a phone saving power).
   */
  #estimateRefresh(interval: number): void {
    if (interval > 4 && interval < 40) {
      this.#refreshMs = Math.min(this.#refreshMs * 1.002, interval);
    }
  }

  /** Times a frame drawn while the camera moves, from its draw until the GPU finished it */
  #measureMotionFrame(interval: number): void {
    // A frame drawn outside an animation frame has no interval to cap a stall after its draw
    if (!this.#cameraRestTimer || !Number.isFinite(interval)) {
      return;
    }
    const device = (this.gl.backend as { device?: GPUDevice | null }).device;
    const move = this.#cameraRests;
    const drawStart = this.#sceneDrawStart;
    void device?.queue.onSubmittedWorkDone().then(() => {
      const frameMs = performance.now() - drawStart;
      if (
        !this.#disposed &&
        move === this.#cameraRests &&
        this.#motionResolution.frameDone(frameMs, interval, this.#refreshMs)
      ) {
        this.#applyPixelRatio();
        this.queueAnimationFrame();
      }
    });
  }

  #resizeHandler = (size: THREE.Vector2): void => {
    // A collapsed panel (e.g. while another one is fullscreen) keeps its last size: a 0-sized
    // WebGPU canvas fails validation. The next real resize repaints it.
    if (size.width === 0 || size.height === 0) {
      return;
    }
    this.#applyPixelRatio();
    this.gl.setSize(size.width, size.height);
    this.sharedMap?.map.setPixelRatio(this.ownerWindow.devicePixelRatio);
    this.sharedMap?.map.resize();
    this.cameraHandler.handleResize(size.width, size.height, this.ownerWindow.devicePixelRatio);

    const renderSize = this.gl.getDrawingBufferSize(tempVec2);
    log.debug(`Resized renderer to ${renderSize.width}x${renderSize.height}`);
    this.animationFrame();
  };

  /** Object picking is off while a tool (measure, publish, frame pick) takes the clicks */
  #toolActive(): boolean {
    return (
      this.measurementTool.state !== "idle" ||
      this.publishClickTool.state !== "idle" ||
      this.framePicking
    );
  }

  /**
   * Whether a pick that read back can still report: it is the latest of its kind, picking is still
   * on with no tool taking over, and the device wasn't lost meanwhile (no result, not an empty one)
   */
  #pickStillWanted(request: number, latestRequest: number): boolean {
    return (
      request === latestRequest && this.#pickingEnabled && !this.#toolActive() && this.#gpuReady
    );
  }

  #clickHandler = (cursorCoords: THREE.Vector2): void => {
    if (!this.#pickingEnabled) {
      this.setSelectedRenderable(undefined);
      return;
    }
    if (this.#toolActive()) {
      return;
    }

    // Input reuses its vector, and the cursor moves on while readbacks are pending
    const cursor = cursorCoords.clone();
    const request = ++this.#clickPickRequest;
    void this.#pickStack(cursor, { ignoreSelection: true }).then((selections) => {
      if (!this.#pickStillWanted(request, this.#clickPickRequest)) {
        return;
      }
      this.setSelectedRenderable(undefined);
      log.debug(`Clicked ${selections.length} renderable(s)`);
      this.emit("renderablesClicked", selections, cursor, this);
    });
  };

  readonly #hoverHandler = async (cursorCoords: THREE.Vector2): Promise<void> => {
    if (!this.#pickingEnabled || this.#toolActive()) {
      return;
    }

    const cursor = cursorCoords.clone();
    const request = ++this.#hoverPickRequest;
    const outdated = setTimeout(() => {
      if (request === this.#hoverPickRequest) {
        this.emit("hoverEnded", this);
      }
    }, HOVER_OUTDATED_MS);
    const selections = await this.#pickStack(cursor).finally(() => {
      clearTimeout(outdated);
    });
    if (!this.#pickStillWanted(request, this.#hoverPickRequest)) {
      return;
    }
    this.emit("renderableHovered", selections, cursor, this);
  };

  /** Nothing is hovered anymore, whatever a pick still reading back finds */
  #endHover(): void {
    this.#hoverPickRequest++;
    this.emit("hoverEnded", this);
  }

  /**
   * Every renderable that can be seen under the cursor, nearest first: picks, and while that hits
   * something see-through, skips it and picks again. The selected object is drawn above everything
   * else, so it comes first, unless `ignoreSelection`: then it is where it is in the scene, so that
   * a large one doesn't keep what it covers from being clicked. Only the 1-pixel picking target is
   * drawn; the canvas is untouched.
   */
  async #pickStack(
    cursorCoords: THREE.Vector2,
    { ignoreSelection = false }: { ignoreSelection?: boolean } = {},
  ): Promise<PickedRenderable[]> {
    const selections: PickedRenderable[] = [];
    const hidden = new Set<THREE.Object3D>();
    const layers: PickLayer[] = ignoreSelection
      ? ["all"]
      : this.#selectedRenderable && !this.#selectionLost
        ? ["selected", "default"]
        : ["default"];
    for (const layer of layers) {
      while (selections.length < MAX_SELECTIONS) {
        const picked = await this.#pickSingleObject(cursorCoords, hidden, layer);
        // Guards against a loop should something hidden still report
        if (!picked || hidden.has(picked.hide)) {
          break;
        }
        selections.push(picked.selection);
        hidden.add(picked.hide);
        if (!picked.isSeeThrough) {
          return selections;
        }
      }
    }
    return selections;
  }

  #transformOptions({ topic, receiveTime }: MessageEvent): {
    isStatic: boolean;
    receiveTime: bigint;
    topic: string;
  } {
    return {
      isStatic: this.isStaticTransformTopic(topic),
      receiveTime: toNanoSec(receiveTime),
      topic,
    };
  }

  readonly #handleFrameTransform = (event: MessageEvent<DeepPartial<FrameTransform>>): void => {
    // foxglove.FrameTransform - Ingest this single transform into our TF tree
    const tf = normalizeFrameTransform(event.message);
    const options = this.#transformOptions(event);
    this.#addStampedTransform(tf.parent_frame_id, tf.child_frame_id, tf.timestamp, tf, options);
  };

  readonly #handleFrameTransforms = (event: MessageEvent<DeepPartial<FrameTransforms>>): void => {
    // foxglove.FrameTransforms - Ingest the list of transforms into our TF tree
    const frameTransforms = normalizeFrameTransforms(event.message);
    const options = this.#transformOptions(event);
    for (const tf of frameTransforms.transforms) {
      this.#addStampedTransform(tf.parent_frame_id, tf.child_frame_id, tf.timestamp, tf, options);
    }
  };

  #addTransformMessage(
    tf: TransformStamped,
    options: { isStatic: boolean; receiveTime: bigint; topic: string },
  ): void {
    this.#addStampedTransform(
      this.normalizeFrameId(tf.header.frame_id),
      this.normalizeFrameId(tf.child_frame_id),
      tf.header.stamp,
      tf.transform,
      options,
    );
  }

  readonly #handleTFMessage = (event: MessageEvent<DeepPartial<TFMessage>>): void => {
    // tf2_msgs/TFMessage - Ingest the list of transforms into our TF tree
    const tfMessage = normalizeTFMessage(event.message);
    const options = this.#transformOptions(event);
    for (const tf of tfMessage.transforms) {
      this.#addTransformMessage(tf, options);
    }
  };

  readonly #handleTransformStamped = (event: MessageEvent<DeepPartial<TransformStamped>>): void => {
    // geometry_msgs/TransformStamped - Ingest this single transform into our TF tree
    const tf = normalizeTransformStamped(event.message);
    this.#addTransformMessage(tf, this.#transformOptions(event));
  };

  #handleTopicsAction = (action: SettingsTreeAction): void => {
    const visible = showHideAllValue(action);
    if (visible != undefined && action.payload.path.length === 1) {
      this.#setTopicsVisible(visible);
    }
    const [, topic, field] = action.payload.path;
    if (action.action === "update" && topic != undefined && field === "sync") {
      const isSynced = action.payload.value === true;
      this.updateConfig((draft) => {
        (draft.syncedTopics ??= {})[topic] = isSynced;
      });
      this.updateAllSettingsNodes();
    }
  };

  /**
   * Shows or hides topics (all of them, or only `onlyTopics`) like their visibility checkbox does,
   * so the config, the settings tree and the renderables all follow.
   */
  // eslint-disable-next-line @digitalis/no-boolean-parameters
  #setTopicsVisible(value: boolean, onlyTopics?: ReadonlySet<string>): void {
    for (const extension of this.sceneExtensions.values()) {
      for (const node of extension.settingsNodes()) {
        const [root, topic] = node.path;
        if (root === "topics" && (onlyTopics == undefined || onlyTopics.has(topic ?? ""))) {
          extension.handleSettingsAction({
            action: "update",
            payload: { path: [...node.path, "visible"], input: "boolean", value },
          });
        }
      }
    }
  }

  #handleCustomLayersAction = (action: SettingsTreeAction): void => {
    const path = action.payload.path;
    if (action.action !== "perform-node-action" || path.length !== 1 || path[0] !== "layers") {
      return;
    }
    log.debug(`handleCustomLayersAction(${action.payload.id})`);

    // Remove `-{uuid}` from the actionId to get the layerId
    const actionId = action.payload.id;
    const layerId = actionId.slice(0, -37);
    const instanceId = actionId.slice(-36);

    const entry = this.#customLayerActions.get(layerId);
    if (!entry) {
      throw new Error(`No custom layer action found for "${layerId}"`);
    }

    // Regenerate the action menu entry with a new instanceId. The unique instanceId is generated
    // here so we can deduplicate multiple callbacks for the same menu click event
    const { label, icon } = entry.action;
    this.addCustomLayerAction({ layerId, label, icon, handler: entry.handler });

    // Trigger the add custom layer action handler
    entry.handler(instanceId);

    // Update the Custom Layers node label with the number of custom layers
    this.updateCustomLayersCount();
  };

  /**
   * The 3D point (in render frame coordinates) of the nearest pickable surface under a canvas pixel,
   * or undefined when nothing pickable is there. `camera` defaults to the active view camera.
   */
  public async pickPoint(
    cursorCoords: THREE.Vector2,
    out: THREE.Vector3,
    camera:
      | THREE.OrthographicCamera
      | THREE.PerspectiveCamera = this.cameraHandler.getActiveCamera(),
  ): Promise<THREE.Vector3 | undefined> {
    // The pick is drawn now (only its readback is awaited) and the camera or canvas can change
    // before it arrives: take the ray and camera pose the pick was drawn with
    // A selected object is on a layer picks don't draw
    const selected = this.#selectionLost ? undefined : this.#selectedRenderable?.renderable;
    if (selected) {
      deselectObject(selected);
    }
    const pending = this.#pick(cursorCoords, undefined, camera);
    if (selected) {
      selectObject(selected);
    }
    const { width, height } = this.input.canvasSize;
    // A point on the cursor's ray in view space, scaled to the picked view depth below
    const ray = new THREE.Vector3(
      (cursorCoords.x / width) * 2 - 1,
      -(cursorCoords.y / height) * 2 + 1,
      0.5,
    ).applyMatrix4(camera.projectionMatrixInverse);
    const cameraWorld = camera.matrixWorld.clone();
    const hit = await pending;
    if (!hit) {
      return undefined;
    }
    if ((camera as Partial<THREE.OrthographicCamera>).isOrthographicCamera === true) {
      ray.z = -hit.viewDepth;
    } else {
      ray.multiplyScalar(hit.viewDepth / -ray.z);
    }
    return out.copy(ray).applyMatrix4(cameraWorld);
  }

  /** The topmost object under the cursor, or undefined for the background */
  public async pickObject(cursorCoords: THREE.Vector2): Promise<THREE.Object3D | undefined> {
    const hit = await this.#pick(cursorCoords);
    return hit ? this.#scene.getObjectById(hit.objectId) : undefined;
  }

  async #pick(
    cursorCoords: THREE.Vector2,
    hidden?: ReadonlySet<THREE.Object3D>,
    camera:
      | THREE.OrthographicCamera
      | THREE.PerspectiveCamera = this.cameraHandler.getActiveCamera(),
    layer: PickLayer = "default",
  ): Promise<PickResult | undefined> {
    if (!this.#gpuReady || this.#disposed) {
      return undefined;
    }
    if (layer === "selected") {
      camera.layers.set(LAYER_SELECTED);
    } else {
      camera.layers.set(LAYER_DEFAULT);
      // Batched markers draw as instances but pick as themselves
      camera.layers.enable(LAYER_PICK_ONLY);
      if (layer === "all") {
        camera.layers.enable(LAYER_SELECTED);
      }
    }
    try {
      // The pick is drawn synchronously; only its readback is awaited
      return await this.#picker.pick(cursorCoords.x, cursorCoords.y, camera, hidden);
    } catch (error) {
      // A readback cancelled by device loss or disposal is no result; anything else is a bug
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- changes while awaiting
      if (this.#gpuReady && !this.#disposed) {
        log.error(error);
      }
      return undefined;
    }
  }

  async #pickSingleObject(
    cursorCoords: THREE.Vector2,
    hidden: ReadonlySet<THREE.Object3D>,
    layer: PickLayer,
  ): Promise<
    | {
        selection: PickedRenderable;
        /** Skip this to see what is behind it */
        hide: THREE.Object3D;
        isSeeThrough: boolean;
      }
    | undefined
  > {
    for (let attempt = 0; attempt < MAX_STALE_PICKS; attempt++) {
      const drawnAt = performance.now();
      const hit = await this.#pick(cursorCoords, hidden, undefined, layer);
      if (!hit) {
        return undefined;
      }
      const pickedObject = this.#scene.getObjectById(hit.objectId);

      // The highest ancestor of the picked object that is a Renderable
      let renderable: Renderable | undefined;
      let maybeRenderable = pickedObject as Partial<Renderable> | undefined;
      while (maybeRenderable) {
        if (maybeRenderable.pickable === true) {
          renderable = maybeRenderable as Renderable;
        }
        maybeRenderable = (maybeRenderable.parent ?? undefined) as Partial<Renderable> | undefined;
      }
      if (!pickedObject || !renderable) {
        log.warn(`No Renderable found for objectId ${hit.objectId} (name="${pickedObject?.name}")`);
        return undefined;
      }
      const part = renderable.pickedPart(pickedObject, hit.instanceIndex, drawnAt);
      if (part === "stale") {
        continue;
      }
      return {
        selection: {
          ...part,
          object: isWithin(pickedObject, part.renderable) ? pickedObject : part.renderable,
          name: part.renderable.name,
        },
        hide: renderable.pickedWith(),
        isSeeThrough: isSeeThrough(pickedObject),
      };
    }
    return undefined;
  }

  #updateFrameErrors(): void {
    if (this.followFrameId == undefined) {
      // No frames available
      this.settings.errors.add(
        FOLLOW_TF_PATH,
        NO_FRAME_SELECTED,
        i18next.t("threeDee:noCoordinateFramesFound"),
      );
      return;
    }

    this.settings.errors.remove(FOLLOW_TF_PATH, NO_FRAME_SELECTED);

    const frame = this.transformTree.frame(this.followFrameId);

    // The follow frame id should be chosen from a frameId that exists, but
    // we still need to watch out for the case that the transform tree was
    // cleared before that could be updated
    if (!frame) {
      this.settings.errors.add(
        FOLLOW_TF_PATH,
        FOLLOW_FRAME_NOT_FOUND,
        i18next.t("threeDee:frameNotFound", {
          frameId: this.followFrameId,
        }),
      );
      return;
    }

    this.settings.errors.remove(FOLLOW_TF_PATH, FOLLOW_FRAME_NOT_FOUND);
  }
  public getMenuItems = (): PanelMenuItem[] => {
    return Array.from(this.sceneExtensions.values()).flatMap((extension) =>
      extension.getMenuItems(),
    );
  };

  public getDropStatus = (paths: readonly DraggedMessagePath[]): MessagePathDropStatus => {
    const effects: ("add" | "replace")[] = [];
    for (const path of paths) {
      let effect: "add" | "replace" | undefined;
      for (const extension of this.sceneExtensions.values()) {
        const maybeEffect = extension.getDropEffectForPath(path);
        if (maybeEffect) {
          effect = maybeEffect;
          break;
        }
      }
      effect ??= this.#isShowableTopic(path) ? "add" : undefined;
      // if a single path does not have a drop effect, all paths are not droppable
      if (effect == undefined) {
        return { canDrop: false };
      }
      effects.push(effect);
    }
    // prioritize replace effect over add
    const finalEffect = effects.includes("replace") ? "replace" : "add";

    return {
      canDrop: true,
      effect: finalEffect,
    };
  };

  public handleDrop = (paths: readonly DraggedMessagePath[]): void => {
    for (const path of paths) {
      for (const extension of this.sceneExtensions.values()) {
        extension.handleDropPath(path);
      }
    }
    const topics = paths
      .filter((path) => this.#isShowableTopic(path))
      .map((path) => path.topicName);
    if (topics.length > 0) {
      this.#setTopicsVisible(true, new Set(topics));
    }
  };

  /** A topic the 3D scene can draw (e.g. markers, point clouds): dropping it turns it on */
  #isShowableTopic(path: DraggedMessagePath): boolean {
    if (this.interfaceMode !== "3d" || !path.isTopic || path.rootSchemaName == undefined) {
      return false;
    }
    // A topic can also be drawn through a message converter to a schema the scene draws
    const schemas = [
      path.rootSchemaName,
      ...(this.topicsByName?.get(path.topicName)?.convertibleTo ?? []),
    ];
    return schemas.some((schema) => this.schemaSubscriptions.has(schema));
  }

  public setCustomCameraModels(newCameraModels: CameraModelsMap): void {
    this.customCameraModels = newCameraModels;
  }
}

function queueMessage(
  messageEvent: Readonly<MessageEvent>,
  subscriptions: RendererSubscription[] | undefined,
): void {
  if (subscriptions) {
    for (const subscription of subscriptions) {
      subscription.queue = subscription.queue ?? [];
      subscription.queue.push(messageEvent);
    }
  }
}

function isWithin(object: THREE.Object3D | undefined, ancestor: THREE.Object3D): boolean {
  let node: THREE.Object3D | null | undefined = object;
  while (node && node !== ancestor) {
    node = node.parent;
  }
  return node === ancestor;
}

/** Whether something behind `object` can be seen through it */
function isSeeThrough(object: THREE.Object3D): boolean {
  const { material } = object as Partial<THREE.Mesh>;
  return (
    object.userData.isSeeThrough === true || // points have no material of their own
    [material].flat().some((each) => each?.transparent === true)
  );
}

function selectObject(object: THREE.Object3D) {
  object.layers.set(LAYER_SELECTED);
  object.traverse((child) => {
    child.layers.set(LAYER_SELECTED);
  });
}

function deselectObject(object: THREE.Object3D) {
  object.layers.set(LAYER_DEFAULT);
  // Back to its own layer: a batched mesh draws through its batch again
  object.traverse((child) => {
    child.layers.set(child.userData.pickOnly === true ? LAYER_PICK_ONLY : LAYER_DEFAULT);
  });
}

/**
 * Creates a skeleton settings tree. The tree contents are filled in by scene extensions.
 * This dictates the order in which groups appear in the settings editor.
 */
function baseSettingsTree(interfaceMode: InterfaceMode): DocumentedNodes {
  const keys: string[] = [];
  keys.push(interfaceMode === "image" ? "imageMode" : "general", "scene");
  if (interfaceMode === "image") {
    keys.push("imageAnnotations", "imageOverlays");
  }
  if (interfaceMode === "3d") {
    keys.push("cameraState");
  }
  keys.push("transformSettings", "transforms", "topics", "layers");
  if (interfaceMode === "3d") {
    keys.push("publish");
  }
  return Object.fromEntries(keys.map((key) => [key, {}]));
}
