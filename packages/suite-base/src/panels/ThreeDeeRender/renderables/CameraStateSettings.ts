// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { mat4 } from "gl-matrix";
import { t } from "i18next";
import * as _ from "lodash-es";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { SettingsTreeAction } from "@digitalis/suite";
import { ICameraHandler } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ICameraHandler";
import {
  AnyFrameId,
  CoordinateFrame,
  Pose,
  UserFrameId,
  MAX_DURATION,
  makePose,
  mat4Identity,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";

import type { FollowMode } from "../IRenderer";
import type { Renderer } from "../Renderer";
import { SceneExtension } from "../SceneExtension";
import { SettingsTreeEntry } from "../SettingsManager";
import {
  CameraState,
  DEFAULT_CAMERA_STATE,
  DEFAULT_ORBIT_CONTROLS_CONFIG,
  makeTrackpadScrollDetector,
} from "../camera";
import { CanvasPoint, GroundView, groundPan, groundZoomAnchor } from "../groundNavigation";
import { frameSettingsNode, viewSettingsNode } from "../settingsNodes/global";

/** Number fields of the camera settings node, see `viewSettingsNode` */
const CAMERA_NUMBER_KEYS = ["distance", "thetaOffset", "phi", "fovy", "near", "far"] as const;

const DISPLAY_FRAME_NOT_FOUND = "DISPLAY_FRAME_NOT_FOUND";

type HeldOffset = Pick<CoordinateFrame, "offsetPosition" | "offsetEulerDegrees">;

const UNIT_X = new THREE.Vector3(1, 0, 0);
const UNIT_Z = new THREE.Vector3(0, 0, 1);
const PI_2 = Math.PI / 2;

// used for holding unfollowPoseSnapshot in render frame every new frame
const snapshotInRenderFrame = makePose();

const tempVec3 = new THREE.Vector3();

const tempSpherical = new THREE.Spherical();
const tempEuler = new THREE.Euler();
// In double precision, for frames far from their root
const tempMat4 = mat4Identity();
const tempMat4B = mat4Identity();
const tempMatrix = new THREE.Matrix4();
const tempScale = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();
const tempPosition = new THREE.Vector3();
const FOLLOW_TF_PATH = ["general", "followTf"];
const FIXED_FRAME_PATH = ["general", "fixedFrame"];
/** How long the camera must rest before its state is written to the config and settings tree */
const CAMERA_COMMIT_DELAY_MS = 150;
export class CameraStateSettings extends SceneExtension implements ICameraHandler {
  // The frameId's of the fixed and render frames used to create the current unfollowPoseSnapshot
  #unfollowSnapshotFrameIds:
    | {
        render: UserFrameId;
        fixed: UserFrameId;
      }
    | undefined;

  // The pose of the render frame in the fixed frame when following was disabled
  // This is used to position and orient the camera from the fixed frame in the render frame
  public unfollowPoseSnapshot: Pose | undefined;

  /** Offsets the frames had when the view was held, see holdView() */
  #heldOffsets: Map<AnyFrameId, HeldOffset> | undefined;

  #controls: OrbitControls;
  /** Removes this camera's own listeners on the canvas, see dispose() */
  readonly #canvasListeners: AbortController;
  #isUpdatingCameraState = false;
  /** Ground point that the zoom in progress moves toward */
  #zoomAnchor: THREE.Vector3 | undefined;
  #canvas: HTMLCanvasElement;

  // This group is used to transform the cameras based on the Frame follow mode
  // quaternion is affected in stationary and position-only follow modes
  // both position and quaternion of the group are affected in stationary mode
  #cameraGroup: THREE.Group;
  #perspectiveCamera: THREE.PerspectiveCamera;
  #orthographicCamera: THREE.OrthographicCamera;
  #aspect: number;

  public constructor(renderer: Renderer, canvas: HTMLCanvasElement, aspect: number) {
    super("foxglove.CameraStateSettings", renderer);

    // for Frame settings, we need to listen to the transform tree to update settings when new possible display frames are present
    renderer.on("transformTreeUpdated", this.#handleTransformTreeUpdated);

    renderer.on("cameraMove", this.#handleCameraMove);

    renderer.settings.errors.on("update", this.#handleErrorChange);
    renderer.settings.errors.on("clear", this.#handleErrorChange);
    renderer.settings.errors.on("remove", this.#handleErrorChange);

    this.#canvas = canvas;
    this.#perspectiveCamera = new THREE.PerspectiveCamera();
    this.#orthographicCamera = new THREE.OrthographicCamera();
    this.#cameraGroup = new THREE.Group();

    this.#cameraGroup.add(this.#perspectiveCamera);
    this.#cameraGroup.add(this.#orthographicCamera);
    this.add(this.#cameraGroup);

    // Trackpad: two-finger scroll pans like a drag, and Shift or Alt+scroll orbits like a
    // right-drag. Pinch and mouse wheels fall through to OrbitControls' zoom. Registered before OrbitControls (and
    // in the capture phase) so it can claim the event first.
    // From the canvas's window: a popout's canvas takes only that window's signals
    this.#canvasListeners = new (canvas.ownerDocument.defaultView ?? window).AbortController();
    const isTrackpadPan = makeTrackpadScrollDetector();
    canvas.addEventListener(
      "wheel",
      (event) => {
        if (!isTrackpadPan(event)) {
          this.#aimZoom(this.#canvasPoint(event));
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!this.#controls.enabled) {
          return;
        }
        if (event.shiftKey || event.altKey) {
          const radiansPerPixel = (2 * Math.PI) / canvas.clientHeight;
          this.#controls.rotateLeft(-event.deltaX * radiansPerPixel);
          this.#controls.rotateUp(-event.deltaY * radiansPerPixel);
        } else {
          const from = this.#canvasPoint(event);
          this.#pan(from, { x: from.x - event.deltaX, y: from.y - event.deltaY });
        }
      },
      { capture: true, passive: false, signal: this.#canvasListeners.signal },
    );

    this.#controls = new OrbitControls(this.#perspectiveCamera, this.#canvas);
    this.#controls.screenSpacePanning = DEFAULT_ORBIT_CONTROLS_CONFIG.screenSpacePanning;
    this.#controls.mouseButtons.LEFT = DEFAULT_ORBIT_CONTROLS_CONFIG.mouseButtons.LEFT;
    this.#controls.mouseButtons.MIDDLE = DEFAULT_ORBIT_CONTROLS_CONFIG.mouseButtons.MIDDLE;
    this.#controls.mouseButtons.RIGHT = DEFAULT_ORBIT_CONTROLS_CONFIG.mouseButtons.RIGHT;
    this.#controls.touches.ONE = DEFAULT_ORBIT_CONTROLS_CONFIG.touches.ONE;
    this.#controls.touches.TWO = DEFAULT_ORBIT_CONTROLS_CONFIG.touches.TWO;
    // OrbitControls pans at the speed of the orbit target, whatever is under the cursor, so
    // #listenForDragPan does it instead
    this.#controls.panSpeed = 0;
    this.#listenForDragPan();
    // Every user zoom (wheel, pinch) fires "start" first, so programmatic camera changes never
    // leave a stale value here.
    let lastDistance = 0;
    this.#controls.addEventListener("start", () => {
      lastDistance = this.#controls.getDistance();
    });
    this.#controls.addEventListener("change", () => {
      if (this.#isUpdatingCameraState) {
        return;
      }
      // Pan and zoom speed scale with the distance to the orbit target, so zooming in toward the
      // target makes everything crawl and zoom stalls at the target. Once a zoom-in gets closer
      // than twice the near plane, push the target forward instead, so the camera flies through
      // at a steady speed.
      const { cameraState } = renderer.config;
      const distance = this.#controls.getDistance();
      // OrbitControls zooms toward the orbit target; shift that to the point under the cursor
      if (this.#zoomAnchor && lastDistance > 0 && distance !== lastDistance) {
        const amount = 1 - distance / lastDistance;
        const { target } = this.#controls;
        this.#moveCamera(
          (this.#zoomAnchor.x - target.x) * amount,
          (this.#zoomAnchor.y - target.y) * amount,
        );
        this.#zoomAnchor = undefined;
      }
      const minDistance = cameraState.near * 2;
      if (cameraState.perspective && distance < lastDistance && distance < minDistance) {
        const forward = tempVec3
          .subVectors(this.#controls.target, this.#perspectiveCamera.position)
          .normalize();
        this.#controls.target.addScaledVector(forward, minDistance - distance);
      }
      lastDistance = this.#controls.getDistance();
      renderer.emit("cameraMove", renderer);
    });

    // Screen space panning when holding Alt key
    const { signal } = this.#canvasListeners;
    canvas.addEventListener(
      "keydown",
      (event) => {
        if (event.altKey) {
          this.#controls.screenSpacePanning = true;
        }
      },
      { signal },
    );
    canvas.addEventListener(
      "keyup",
      (event) => {
        if (!event.altKey) {
          this.#controls.screenSpacePanning = false;
        }
      },
      { signal },
    );

    // Turning two fingers around each other turns the scene with them, as in map apps.
    // OrbitControls' own two-finger rotation only follows their midpoint.
    renderer.input.on("pinch", this.#handlePinch);

    // Make the canvas able to receive keyboard events and setup WASD controls
    canvas.tabIndex = 0;
    this.#aspect = aspect;
    canvas.addEventListener(
      "keydown",
      ({ ctrlKey, metaKey }) => {
        // OrbitControls would take Ctrl+S or Cmd+W for its own keys
        this.#controls.keys =
          ctrlKey || metaKey
            ? { LEFT: "none", RIGHT: "none", UP: "none", BOTTOM: "none" }
            : DEFAULT_ORBIT_CONTROLS_CONFIG.keys;
      },
      { signal },
    );
    this.#controls.listenToKeyEvents(canvas);
  }

  public override dispose(): void {
    // A new renderer reuses this canvas: the old wheel listener (capture phase, first in line)
    // would swallow its trackpad scrolls and keep this renderer alive
    this.#canvasListeners.abort();
    this.renderer.input.off("pinch", this.#handlePinch);
    this.#controls.dispose();
    this.#commitCameraState.cancel();
    // for camera settings
    this.renderer.off("cameraMove", this.#handleCameraMove);

    // for frame settings
    this.renderer.off("transformTreeUpdated", this.#handleTransformTreeUpdated);

    this.renderer.settings.errors.off("update", this.#handleErrorChange);
    this.renderer.settings.errors.off("clear", this.#handleErrorChange);
    this.renderer.settings.errors.off("remove", this.#handleErrorChange);

    super.dispose();
  }

  public override settingsNodes(): SettingsTreeEntry[] {
    return [this.#cameraSettingsNode(), this.#frameSettingsNode()];
  }

  #cameraSettingsNode(): SettingsTreeEntry {
    const node = viewSettingsNode(this.renderer.config, this.renderer.cameraSyncError());
    return { path: ["cameraState"], node: { ...node, handler: this.handleSettingsAction } };
  }

  #frameSettingsNode(): SettingsTreeEntry {
    const config = this.renderer.config;
    const handler = this.handleSettingsAction;

    // If the user-selected frame does not exist, show it in the dropdown
    // anyways. A settings node error will be displayed
    let followTfOptions = this.renderer.coordinateFrameList;
    const followFrameId = this.renderer.followFrameId;

    this.#updateFollowTfError();

    // always show current config value if it exists
    const followTfValue = config.followTf ?? followFrameId;
    if (followTfValue != undefined && !this.renderer.transformTree.hasFrame(followTfValue)) {
      followTfOptions = [
        { label: CoordinateFrame.DisplayName(followTfValue), value: followTfValue },
        ...followTfOptions,
      ];
    }

    const followTfError = this.renderer.settings.errors.errors.errorAtPath(FOLLOW_TF_PATH);

    // Root frame first (the default), then every frame; a saved frame that is gone stays listed
    const rootFrameId = this.renderer.transformTree.frame(followTfValue ?? "")?.root().id;
    const fixedFrameOptions = [
      {
        label:
          rootFrameId == undefined
            ? t("threeDee:rootFrame")
            : t("threeDee:rootFrameNamed", { frameId: CoordinateFrame.DisplayName(rootFrameId) }),
        value: undefined,
      },
      ...this.renderer.coordinateFrameList,
    ];
    if (
      config.fixedFrame != undefined &&
      !this.renderer.transformTree.hasFrame(config.fixedFrame)
    ) {
      fixedFrameOptions.splice(1, 0, {
        label: CoordinateFrame.DisplayName(config.fixedFrame),
        value: config.fixedFrame,
      });
    }

    const node = frameSettingsNode(
      {
        followTf: followTfValue,
        followMode: config.followMode,
        fixedFrame: config.fixedFrame,
        synchronize: config.synchronize,
      },
      followTfOptions,
      followTfError,
      fixedFrameOptions,
      this.renderer.settings.errors.errors.errorAtPath(FIXED_FRAME_PATH),
    );
    return { path: ["general"], node: { ...node, handler } };
  }
  public override handleSettingsAction = (action: SettingsTreeAction): void => {
    // Write a pending camera move first, so the edit applies on top of the camera the user sees
    this.#commitCameraState.flush();
    if (action.action === "perform-node-action" && action.payload.id === "reset-camera") {
      this.#releaseView();
      this.renderer.updateConfig((draft) => {
        draft.cameraState = structuredClone(DEFAULT_CAMERA_STATE);
      });
      this.#applyConfigCamera();
      this.updateSettingsTree();
      return;
    }

    if (action.action !== "update" || action.payload.path.length === 0) {
      return;
    }

    const {
      path: [category],
      path,
      value,
    } = action.payload;

    // camera settings
    if (category === "cameraState") {
      if (path[1] === "syncCamera") {
        // Update the configuration. This is done manually since syncCamera is under `scene`, not `cameraState`
        this.renderer.updateConfig((draft) => {
          draft.scene.syncCamera = value as boolean;
        });
      } else if (path[1] === "logDepth") {
        this.renderer.updateConfig((draft) => {
          draft.scene.logDepth = value === true;
        });
      } else {
        const { payload } = action;
        if (path[1] === "targetOffset") {
          this.#releaseView();
        }
        const numberKey = CAMERA_NUMBER_KEYS.find((key) => key === path[1]);
        // A cleared field stores undefined, but the camera needs every value: use the default
        this.renderer.updateConfig((draft) => {
          if (payload.input === "number" && numberKey != undefined) {
            draft.cameraState[numberKey] = payload.value ?? DEFAULT_CAMERA_STATE[numberKey];
          } else if (payload.input === "boolean" && path[1] === "perspective") {
            draft.cameraState.perspective = payload.value ?? DEFAULT_CAMERA_STATE.perspective;
          } else if (payload.input === "vec3" && path[1] === "targetOffset") {
            const fallback = DEFAULT_CAMERA_STATE.targetOffset;
            draft.cameraState.targetOffset = [
              payload.value?.[0] ?? fallback[0],
              payload.value?.[1] ?? fallback[1],
              payload.value?.[2] ?? fallback[2],
            ];
          }
        });
        this.#applyConfigCamera();
      }

      this.updateSettingsTree();
    }

    // frame settings
    if (category === "general") {
      if (path[1] === "followTf") {
        const followTf = value as string | undefined;
        this.#releaseView();
        // Update the configuration. This is done manually since followTf is at the top level of
        // config, not under `general`
        this.renderer.updateConfig((draft) => {
          draft.followTf = followTf;
        });

        this.#updateFollowFrameId();
        this.renderer.settings.errors.clearPath(["general", "followTf"]);
      } else if (path[1] === "fixedFrame") {
        // Stored at the top level of config, not under `general`
        this.renderer.updateConfig((draft) => {
          draft.fixedFrame = value as string | undefined;
        });
        this.renderer.settings.errors.clearPath(FIXED_FRAME_PATH);
      } else if (path[1] === "followMode") {
        const followMode = value as FollowMode;
        this.#releaseView();
        // Update the configuration. This is done manually since followMode is at the top level of
        // config, not under `general`
        this.renderer.updateConfig((draft) => {
          // any follow -> stationary no clear
          // stationary -> any follow clear offset (center on frame)
          if (draft.followMode === "follow-none") {
            draft.cameraState.targetOffset = [...DEFAULT_CAMERA_STATE.targetOffset];
            draft.cameraState.thetaOffset = DEFAULT_CAMERA_STATE.thetaOffset;
          } else if (followMode === "follow-pose") {
            draft.cameraState.thetaOffset = DEFAULT_CAMERA_STATE.thetaOffset;
          }
          draft.followMode = followMode;
        });
      } else if (path[1] === "synchronize") {
        // Stored at the top level of config, not under `general`
        this.renderer.updateConfig((draft) => {
          draft.synchronize = value === true;
        });
        // Show or hide the per-topic Sync switches
        this.renderer.updateAllSettingsNodes();
      }

      this.updateSettingsTree();
    }
  };

  // this extension has  NO RENDERABLES so the parent startFrame would do nothing
  public override startFrame(
    currentTime: bigint,
    renderFrameId: AnyFrameId,
    fixedFrameId: AnyFrameId,
  ): void {
    const followMode = this.renderer.config.followMode;

    if (
      followMode === "follow-pose" ||
      // we don't need the unfollow pose snapshot when there are no transforms
      fixedFrameId === CoordinateFrame.FALLBACK_FRAME_ID ||
      renderFrameId === CoordinateFrame.FALLBACK_FRAME_ID
    ) {
      this.#unfollowSnapshotFrameIds = undefined;
      this.unfollowPoseSnapshot = undefined;
      this.#placeHeldView(currentTime, renderFrameId);
      return;
    }

    const poseSnapshot = this.#getUnfollowPoseSnapshot(fixedFrameId, renderFrameId, currentTime);

    const transformTree = this.renderer.transformTree;

    if (poseSnapshot) {
      // transform position of snapshot in fixed frame to the render frame
      const appliedTransform = Boolean(
        transformTree.apply(
          snapshotInRenderFrame,
          poseSnapshot,
          renderFrameId,
          fixedFrameId,
          fixedFrameId,
          currentTime,
          currentTime,
        ),
      );

      if (!appliedTransform) {
        return;
      }
      /**
       * the application of the unfollowPoseSnapshot position and orientation
       * components makes the camera position and rotation static relative to the fixed frame.
       * So when the display frame changes the angle of the camera relative
       * to the scene will not change because only the snapshotPose orientation is applied
       */
      if (followMode === "follow-position") {
        // only make orientation static/stationary in this mode
        // the position still follows the frame
        this.#placeHeldView(currentTime, renderFrameId);
      } else {
        this.#cameraGroup.position.set(
          snapshotInRenderFrame.position.x,
          snapshotInRenderFrame.position.y,
          snapshotInRenderFrame.position.z,
        );
      }
      // this negates the rotation of the changes in renderFrame
      this.#cameraGroup.quaternion.set(
        snapshotInRenderFrame.orientation.x,
        snapshotInRenderFrame.orientation.y,
        snapshotInRenderFrame.orientation.z,
        snapshotInRenderFrame.orientation.w,
      );
    }
  }

  /**
   * Keeps the view where it is when offsets change from now on. Moving the frame that the view
   * follows, or one above it, would otherwise move everything else on screen instead. This lasts
   * until the view is centered on its frame again or follows another one.
   */
  public holdView(): void {
    this.#heldOffsets ??= this.#currentOffsets();
  }

  /** Follows the frames where their offsets put them now */
  #releaseView(): void {
    if (this.#heldOffsets) {
      this.#heldOffsets = this.#currentOffsets();
      this.renderer.queueAnimationFrame();
    }
  }

  #currentOffsets(): Map<AnyFrameId, HeldOffset> {
    return new Map(
      Array.from(
        this.renderer.transformTree.frames().values(),
        ({ id, offsetPosition, offsetEulerDegrees }) => [
          id,
          { offsetPosition, offsetEulerDegrees },
        ],
      ),
    );
  }

  /** Puts the cameras where the render frame would be with the held offsets */
  #placeHeldView(currentTime: bigint, renderFrameId: AnyFrameId): void {
    const group = this.#cameraGroup;
    group.position.set(0, 0, 0);
    group.quaternion.set(0, 0, 0, 1);

    const frame = this.renderer.transformTree.frame(renderFrameId) as CoordinateFrame | undefined;
    const changed: { link: CoordinateFrame; held: HeldOffset; current: HeldOffset }[] = [];
    for (let link = frame; link; link = link.parent()) {
      const held = this.#heldOffsets?.get(link.id);
      const { offsetPosition, offsetEulerDegrees } = link;
      const current = { offsetPosition, offsetEulerDegrees };
      if (!held) {
        // This frame came after the view was held
        this.#heldOffsets?.set(link.id, current);
      } else if (!_.isEqual(held, current)) {
        changed.push({ link, held, current });
      }
    }
    if (!frame || changed.length === 0) {
      return;
    }

    const root = frame.root();
    const readPose = (out: mat4) =>
      CoordinateFrame.GetTransformMatrix(out, root, frame, currentTime, MAX_DURATION);
    const hasCurrent = readPose(tempMat4);
    for (const { link, held } of changed) {
      Object.assign(link, held);
    }
    const hasHeld = readPose(tempMat4B);
    for (const { link, current } of changed) {
      Object.assign(link, current);
    }
    if (hasCurrent && hasHeld && mat4.invert(tempMat4, tempMat4)) {
      mat4.multiply(tempMat4, tempMat4, tempMat4B);
      tempMatrix.fromArray(tempMat4).decompose(group.position, group.quaternion, tempScale);
    }
  }

  /** Pans with a left or middle drag, or one finger */
  #listenForDragPan(): void {
    const { signal } = this.#canvasListeners;
    const pointers = new Map<number, CanvasPoint>();
    let isPanning = false;
    // Registered after OrbitControls and without capture: a press that a tool or a handle claims
    // reaches neither
    this.#canvas.addEventListener(
      "pointerdown",
      (event) => {
        if (event.isPrimary) {
          pointers.clear();
        }
        pointers.set(event.pointerId, this.#canvasPoint(event));
        // OrbitControls rotates with these modifiers
        const hasModifier = event.ctrlKey || event.metaKey || event.shiftKey;
        isPanning =
          event.pointerType === "touch" ||
          ((event.button === 0 || event.button === 1) && !hasModifier);
      },
      { signal },
    );
    this.#canvas.addEventListener(
      "pointermove",
      (event) => {
        const from = pointers.get(event.pointerId);
        if (!from) {
          return;
        }
        const to = this.#canvasPoint(event);
        pointers.set(event.pointerId, to);
        if (isPanning && pointers.size === 1 && this.#controls.enabled) {
          this.#pan(from, to);
        }
      },
      { signal },
    );
    const release = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
    };
    this.#canvas.addEventListener("pointerup", release, { signal });
    this.#canvas.addEventListener("pointercancel", release, { signal });
  }

  #canvasPoint(event: MouseEvent): CanvasPoint {
    const rect = this.#canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  #groundView(): GroundView {
    return {
      camera: this.getActiveCamera(),
      target: this.#controls.target,
      distance: this.#controls.getDistance(),
      width: this.#canvas.clientWidth,
      height: this.#canvas.clientHeight,
    };
  }

  /** Moves the scene with the cursor (or fingers) from one canvas position to another */
  #pan(from: CanvasPoint, to: CanvasPoint): void {
    if (this.#controls.screenSpacePanning) {
      this.#controls.pan(to.x - from.x, to.y - from.y);
      return;
    }
    const shift = groundPan(this.#groundView(), from, to);
    this.#moveCamera(shift.x, shift.y);
    this.#controls.update();
  }

  #moveCamera(x: number, y: number): void {
    for (const position of [this.#perspectiveCamera.position, this.#controls.target]) {
      position.x += x;
      position.y += y;
    }
  }

  #aimZoom(cursor: CanvasPoint): void {
    this.#zoomAnchor = groundZoomAnchor(this.#groundView(), cursor);
  }

  #handlePinch = (
    centerCoords: THREE.Vector2,
    _scale: number,
    _delta: THREE.Vector2,
    rotation: number,
  ): void => {
    // This runs before OrbitControls zooms for the same finger move
    this.#aimZoom(centerCoords);
    if (rotation === 0 || !this.#controls.enabled) {
      return;
    }
    // Seen from below, the scene turns the other way for the same camera move
    const isBelow = this.#controls.getPolarAngle() > PI_2;
    this.#controls.rotateLeft(isBelow ? rotation : -rotation);
  };

  // Camera moves draw straight to the canvas. Writing them to the config re-renders the panel
  // and rebuilds the settings tree, so that only happens once the camera comes to rest.
  #handleCameraMove = (): void => {
    // Also moves the orthographic camera, which the orbit controls don't drive
    this.setCameraState(this.getCameraState());
    this.renderer.queueAnimationFrame();
    this.#commitCameraState();
  };

  // Apply a camera edit here instead of relying on the panel noticing the config change: the
  // config can equal the live camera exactly (e.g. switching to 2D), which skips that update.
  #applyConfigCamera(): void {
    this.setCameraState(this.renderer.config.cameraState);
    this.renderer.queueAnimationFrame();
  }

  #commitCameraState = _.debounce((): void => {
    const cameraState = this.getCameraState();
    if (!_.isEqual(cameraState, this.renderer.config.cameraState)) {
      this.renderer.updateConfig((draft) => {
        draft.cameraState = cameraState;
      });
    }
    this.updateSettingsTree();
  }, CAMERA_COMMIT_DELAY_MS);

  #handleTransformTreeUpdated = (): void => {
    this.#updateFollowFrameId();
    this.updateSettingsTree();
  };

  #updateFollowFrameId() {
    const { followTf } = this.renderer.config;
    const { transformTree } = this.renderer;
    this.#updateFollowTfError();

    const followTfFrameExists = followTf != undefined && transformTree.hasFrame(followTf);
    if (followTfFrameExists) {
      this.renderer.setFollowFrameId(followTf);
      return;
    }

    // No valid renderFrameId set, or new frames have been added, fall back to selecting the
    // heuristically most valid frame (if any frames are present)
    const followFrameId = transformTree.getDefaultFollowFrameId();
    this.renderer.setFollowFrameId(followFrameId);
  }

  #updateFollowTfError = (): void => {
    const { followTf } = this.renderer.config;
    const { transformTree } = this.renderer;

    if (followTf != undefined) {
      const followTfFrameExists = transformTree.hasFrame(followTf);
      if (followTfFrameExists) {
        this.renderer.settings.errors.remove(FOLLOW_TF_PATH, DISPLAY_FRAME_NOT_FOUND);
      } else {
        this.renderer.settings.errors.add(
          FOLLOW_TF_PATH,
          DISPLAY_FRAME_NOT_FOUND,
          t("threeDee:frameNotFound", {
            frameId: followTf,
          }),
        );
      }
    }
  };

  #handleErrorChange = (): void => {
    this.updateSettingsTree();
  };

  // Redefine follow pose snapshot whenever renderFrame or fixedFrame changes
  #getUnfollowPoseSnapshot(fixedFrameId: string, renderFrameId: string, currentTime: bigint) {
    const transformTree = this.renderer.transformTree;
    if (
      this.#unfollowSnapshotFrameIds?.fixed !== fixedFrameId ||
      this.#unfollowSnapshotFrameIds.render !== renderFrameId
    ) {
      this.unfollowPoseSnapshot = makePose();
      // record the pose of the center of the render frame in fixed frame into the snapshot
      transformTree.apply(
        this.unfollowPoseSnapshot,
        this.unfollowPoseSnapshot,
        fixedFrameId,
        fixedFrameId,
        renderFrameId,
        currentTime,
        currentTime,
      );
      this.#unfollowSnapshotFrameIds = {
        fixed: fixedFrameId,
        render: renderFrameId,
      };
    }
    return this.unfollowPoseSnapshot;
  }

  public getActiveCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    return this.renderer.config.cameraState.perspective
      ? this.#perspectiveCamera
      : this.#orthographicCamera;
  }

  public handleResize(width: number, height: number, _pixelRatio: number): void {
    this.#aspect = width / height;
    // Write a pending camera move first, or this would put the camera back where it last rested
    this.#commitCameraState.flush();
    this.setCameraState(this.renderer.config.cameraState);
  }

  public getCameraState(): CameraState {
    const config = this.renderer.config;
    return {
      perspective: config.cameraState.perspective,
      distance: this.#controls.getDistance(),
      phi: THREE.MathUtils.radToDeg(this.#controls.getPolarAngle()),
      thetaOffset: THREE.MathUtils.radToDeg(-this.#controls.getAzimuthalAngle()),
      targetOffset: [this.#controls.target.x, this.#controls.target.y, this.#controls.target.z],
      target: config.cameraState.target,
      targetOrientation: config.cameraState.targetOrientation,
      fovy: config.cameraState.fovy,
      near: config.cameraState.near,
      far: config.cameraState.far,
    };
  }

  public commitPendingCameraState(): void {
    this.#commitCameraState.flush();
  }

  public getCameraDistance(): number {
    return this.#controls.getDistance();
  }

  public setCameraState(cameraState: CameraState): void {
    this.#isUpdatingCameraState = true;
    this.#updateCameras(cameraState);
    // only active for follow pose mode because it introduces strange behavior into the other modes
    // due to the fact that they are manipulating the camera after update with the `cameraGroup`
    if (this.renderer.config.followMode === "follow-pose") {
      // The controls point the camera as if its group were not moved, as it is for a held view
      const { position, quaternion } = this.#cameraGroup;
      tempPosition.copy(position);
      tempQuaternion.copy(quaternion);
      position.set(0, 0, 0);
      quaternion.identity();
      this.#controls.update();
      position.copy(tempPosition);
      quaternion.copy(tempQuaternion);
    }
    this.#isUpdatingCameraState = false;
  }

  /** Translate a CameraState to the three.js coordinate system */
  #updateCameras(cameraState: CameraState): void {
    const targetOffset = tempVec3;
    const config = this.renderer.config;
    targetOffset.fromArray(cameraState.targetOffset);

    const phi = THREE.MathUtils.degToRad(cameraState.phi);
    const theta = -THREE.MathUtils.degToRad(cameraState.thetaOffset);

    // Always update the perspective camera even if the current mode is orthographic. This is needed
    // to make the OrbitControls work properly since they track the perspective camera.
    // https://github.com/foxglove/studio/issues/4138

    // Convert the camera spherical coordinates (radius, phi, theta) to Cartesian (X, Y, Z)
    this.#controls.maxDistance = cameraState.perspective
      ? (this.renderer.sharedMap?.maxCameraDistance ?? Infinity)
      : Infinity;
    tempSpherical.set(Math.min(cameraState.distance, this.#controls.maxDistance), phi, theta);
    this.#perspectiveCamera.position.setFromSpherical(tempSpherical).applyAxisAngle(UNIT_X, PI_2);
    this.#perspectiveCamera.position.add(targetOffset);

    // Convert the camera spherical coordinates (phi, theta) to a quaternion rotation
    this.#perspectiveCamera.quaternion.setFromEuler(tempEuler.set(phi, 0, theta, "ZYX"));
    this.#perspectiveCamera.fov = cameraState.fovy;
    this.#perspectiveCamera.near = cameraState.near;
    this.#perspectiveCamera.far = cameraState.far;
    this.#perspectiveCamera.aspect = this.#aspect;
    this.#perspectiveCamera.updateProjectionMatrix();

    this.#controls.target.copy(targetOffset);

    if (cameraState.perspective) {
      // Unlock the polar angle (pitch axis)
      this.#controls.minPolarAngle = 0;
      this.#controls.maxPolarAngle = Math.PI;
    } else {
      // Lock the polar angle during 2D mode
      const curPolarAngle = THREE.MathUtils.degToRad(config.cameraState.phi);
      this.#controls.minPolarAngle = this.#controls.maxPolarAngle = curPolarAngle;

      this.#orthographicCamera.position.set(targetOffset.x, targetOffset.y, cameraState.far / 2);
      this.#orthographicCamera.quaternion.setFromAxisAngle(UNIT_Z, theta);
      this.#orthographicCamera.left = (-cameraState.distance / 2) * this.#aspect;
      this.#orthographicCamera.right = (cameraState.distance / 2) * this.#aspect;
      this.#orthographicCamera.top = cameraState.distance / 2;
      this.#orthographicCamera.bottom = -cameraState.distance / 2;
      this.#orthographicCamera.near = cameraState.near;
      this.#orthographicCamera.far = cameraState.far;
      this.#orthographicCamera.updateProjectionMatrix();
    }
  }
}
