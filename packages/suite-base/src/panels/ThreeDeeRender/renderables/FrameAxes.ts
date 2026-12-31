// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Label } from "@foxglove/three-text/webgpu";
import { t } from "i18next";
import * as _ from "lodash-es";
import * as THREE from "three";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { Line2 } from "three/examples/jsm/lines/webgpu/Line2.js";
import { Line2NodeMaterial } from "three/webgpu";

import { SettingsTreeAction, SettingsTreeNodeAction } from "@digitalis/suite";
import { DEFAULT_LABEL_SCALE_FACTOR } from "@digitalis/suite-base/panels/ThreeDeeRender/defaults";
import type {
  DocumentedFields,
  DocumentedNodes,
} from "@digitalis/suite-base/panels/shared/documentedSettings";
import type { RosValue } from "@digitalis/suite-base/players/types";
import clipboard from "@digitalis/suite-base/util/clipboard";

import { BaseUserData, Renderable } from "../Renderable";
import type { Renderer } from "../Renderer";
import { SceneExtension } from "../SceneExtension";
import { SettingsTreeEntry } from "../SettingsManager";
import { DARK_LABEL_BACKGROUND, getLuminance, stringToRgb } from "../color";
import { AXIS_LENGTH, BaseSettings, PRECISION_DISTANCE } from "../settings";
import {
  DEFAULT_ADJUST_STEP,
  DEFAULT_AXIS_SCALE,
  DEFAULT_EDITABLE,
  DEFAULT_LINE_COLOR_STR,
  DEFAULT_LINE_WIDTH_PX,
  DEFAULT_ROTATION_CONVENTION,
  frameFields,
  PRECISION_ADJUST_DEGREES,
  transformSettingsNode,
} from "../settingsNodes/global";
import { isThreeDeeShortcut, isTyping } from "../shortcuts";
import {
  AddTransformResult,
  CoordinateFrame,
  Duration,
  makePose,
  MAX_DURATION,
  Transform,
  TransformTree,
} from "../transforms";
import {
  ADJUST_STEPS,
  applyOffset,
  EMPTY_OFFSETS,
  FrameOffset,
  frameOffset,
  formatStaticTransformPublisher,
  formatUrdfJoint,
  formatYaml,
  NudgeKey,
  nudge,
  offsetForResult,
  parseTransformOffsets,
  Quat,
  convertEulerDegrees,
  quatToEulerDegrees,
  quatToRpyDegrees,
  RotationConvention,
  TRANSFORM_OFFSETS_VARIABLE,
  TransformOffsets,
  Vec3,
  withFrameOffset,
} from "../transforms/transformOffsets";
import { useUnattachedFramesStore } from "../transforms/unattachedFrames";
import { Axis } from "./Axis";
import { makeLinePickingMaterial } from "./markers/materials";

export type LayerSettingsTransform = BaseSettings & {
  xyzOffset: Readonly<[number | undefined, number | undefined, number | undefined]>;
  rpyCoefficient: Readonly<[number | undefined, number | undefined, number | undefined]>;
};

const PICKING_LINE_SIZE = 6;
const PI_2 = Math.PI / 2;

const NUDGE_KEYS = new Set<string>([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
]);
/** Edits closer together than this form one undo step (key repeat, dragging a field) */
const UNDO_COALESCE_MS = 500;
const MAX_UNDO_STEPS = 100;
/** How long our own published values count as possible stale echoes */
const ECHO_TIMEOUT_MS = 2000;
const KEYBOARD_HUD_ID = "transforms-keyboard-adjust";
const ORIGINAL_HUD_ID = "transforms-show-original";

const DEFAULT_SETTINGS: LayerSettingsTransform = {
  visible: true,
  frameLocked: true,
  xyzOffset: [0, 0, 0],
  rpyCoefficient: [0, 0, 0],
};

export type FrameAxisUserData = BaseUserData & {
  axis: Axis;
  label: Label;
  /** Width of the label relative to its height */
  labelAspect: number;
  parentLine: Line2;
};

class FrameAxisRenderable extends Renderable<FrameAxisUserData> {
  public override dispose(): void {
    const { label } = this.userData;
    // Its next user may not want it in front of everything
    label.material.depthTest = true;
    label.pickingMaterial.depthTest = true;
    label.mesh.renderOrder = 0;
    this.renderer.labelPool.release(label);
    super.dispose();
  }

  public override details(): Record<string, RosValue> {
    const frame = this.renderer.transformTree.frame(this.userData.frameId);
    const parent = frame?.parent();
    const fixed = frame?.root();

    return {
      child_frame_id: frame?.displayName() ?? "<unknown>",
      parent_frame_id: parent?.displayName() ?? "<unknown>",
      fixed_frame_id: fixed?.displayName() ?? "<unknown>",
    };
  }
}

/** Of the frame with handles and the one that a click would give them */
const PICKED_LABEL_COLOR = "#ffd54a";
/** Opacity of the other frames' axes while one frame has handles */
const ASIDE_OPACITY = 0.55;
/** Lengths on screen of arrows that can be dragged: in CSS pixels, and as a share of the canvas */
const MIN_HANDLE_PX = 80;
const MIN_HANDLE_SHARE = 0.3;
const MAX_HANDLE_SHARE = 0.42;
/** Radius of the rings of a frame with handles, relative to its arrows */
export const RING_RADIUS = 0.68;
/** Names stay readable in front of the scene */
const LABEL_RENDER_ORDER = 10000100;
/** Not quite opaque: an opaque label is drawn before the see-through lines, which then cover it */
const LABEL_BACKGROUND_OPACITY = 0.99;

/** Line height on screen of labels without a size in meters */
const LABEL_PX = 14;

/** What is needed to edit one frame's offset outside of the settings */
export type FrameAdjustment = {
  parent: string;
  offset: FrameOffset | undefined;
  /** Undefined while there is no transform at the current time */
  recorded: { position: Vec3; rotation: Quat } | undefined;
  /** The recorded transform with the offset */
  result: { position: Vec3; rotation: Quat } | undefined;
};

type ScreenBox = { x: number; y: number; width: number; height: number };

/**
 * How many CSS pixels a meter at `position` covers on a canvas of this height. Undefined behind the
 * camera.
 */
export function pixelsPerMeter(
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  position: THREE.Vector3,
  canvasHeight: number,
): number | undefined {
  // Negative in a flipped image
  const scale = Math.abs(camera.projectionMatrix.elements[5] * canvasHeight) / 2;
  if (camera instanceof THREE.OrthographicCamera) {
    return scale;
  }
  const depth = -tempViewPosition.copy(position).applyMatrix4(camera.matrixWorldInverse).z;
  return depth > camera.near ? scale / depth : undefined;
}

/** The box a label covers in CSS pixels, by its center. Changes `position`. */
function screenBox(
  position: THREE.Vector3,
  camera: THREE.Camera,
  canvasSize: THREE.Vector2,
  width: number,
  height: number,
): ScreenBox {
  position.project(camera);
  return {
    x: (position.x * canvasSize.width) / 2,
    y: (position.y * canvasSize.height) / 2,
    width,
    height,
  };
}

function boxesOverlap(a: ScreenBox, b: ScreenBox): boolean {
  return (
    Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height
  );
}

const tempViewPosition = new THREE.Vector3();
const tempVec = new THREE.Vector3();
const tempVecB = new THREE.Vector3();
const tempUp = new THREE.Vector3();
const tempColor = new THREE.Color();
const tempLower: [Duration, Transform] = [0n, Transform.Identity()];
const tempUpper: [Duration, Transform] = [0n, Transform.Identity()];
const tempRecorded = Transform.Identity();
const tempTfPath: [string, string] = ["transforms", ""];
let nextPanelKey = 0;

export class FrameAxes extends SceneExtension<FrameAxisRenderable> {
  public static extensionId = "foxglove.FrameAxes";
  #lineMaterial: Line2NodeMaterial;
  #linePickingMaterial: Line2NodeMaterial;

  /** Screen boxes of the labels shown in this frame */
  readonly #placedLabels: ScreenBox[] = [];
  #labelForegroundColor = 1;
  #labelBackgroundColor = new THREE.Color();
  #lineGeometry: LineGeometry;
  #defaultRenderableSettings: LayerSettingsTransform;

  /** Layout-wide offsets, shared with every 3D and Image panel through a layout variable */
  #offsets: TransformOffsets = EMPTY_OFFSETS;
  /** Values this panel published recently; a late echo of an older one must not undo newer edits */
  #published: { value: TransformOffsets; time: number }[] = [];
  #history: TransformOffsets[] = [];
  /** Undone states, newest last; the next edit drops them */
  #undone: TransformOffsets[] = [];
  /** True while frames are adjusted in the scene, which needs no "Editable offsets" setting */
  public isAdjusting = false;
  /** True while a handle is held: the drag must keep its undo step */
  public isDragging = false;
  /** The frame with handles on it, see setAdjustedFrame() */
  #adjustedFrameId: string | undefined;
  /** The frame that a click would give the handles, see setHoveredFrame() */
  #hoveredFrameId: string | undefined;
  #lastHistoryTime = 0;
  #hudFrameId: string | undefined;
  /** Child -> parent of the static transforms this panel added for frames attached in settings */
  #attached = new Map<string, string>();
  /** This panel's key in the shared list of unattached frames */
  #panelKey = `3d-${nextPanelKey++}`;
  /** Label colors of the frame-to-frame measurement ends and the frame under the cursor */
  #labelHighlights: ReadonlyMap<string, string> = new Map();

  public constructor(
    renderer: Renderer,
    defaultRenderableSettings: Partial<LayerSettingsTransform>,
  ) {
    super(FrameAxes.extensionId, renderer);

    const linewidth = this.renderer.config.scene.transforms?.lineWidth ?? DEFAULT_LINE_WIDTH_PX;
    const color = stringToRgb(
      new THREE.Color(),
      this.renderer.config.scene.transforms?.lineColor ?? DEFAULT_LINE_COLOR_STR,
    ).convertSRGBToLinear();
    this.#lineMaterial = new Line2NodeMaterial({ linewidth, color });

    this.#lineGeometry = this.renderer.sharedGeometry.getGeometry(
      this.constructor.name,
      createLineGeometry,
    );

    this.#linePickingMaterial = makeLinePickingMaterial(PICKING_LINE_SIZE, { worldUnits: false });

    renderer.on("transformTreeUpdated", this.#handleTransformTreeUpdated);
    renderer.on("variablesChange", this.#handleVariablesChange);
    // Capture phase: while adjusting, arrows must not also seek playback (global arrow keys)
    this.renderer.ownerWindow.addEventListener("keydown", this.#handleKeyDown, { capture: true });

    this.#defaultRenderableSettings = { ...DEFAULT_SETTINGS, ...defaultRenderableSettings };
    this.#offsets = parseTransformOffsets(renderer.variables.get(TRANSFORM_OFFSETS_VARIABLE));
    this.#syncAttachedFrames();
    this.#updateHud();
  }

  public override dispose(): void {
    useUnattachedFramesStore.getState().report(this.#panelKey, undefined);
    this.renderer.off("transformTreeUpdated", this.#handleTransformTreeUpdated);
    this.renderer.off("variablesChange", this.#handleVariablesChange);
    this.renderer.ownerWindow.removeEventListener("keydown", this.#handleKeyDown, {
      capture: true,
    });
    // Its trailing call would update the settings of a disposed renderer (and keep it alive)
    this.#throttledUpdateSettingsTree.cancel();
    this.#lineMaterial.dispose();
    this.#linePickingMaterial.dispose();
    super.dispose();
  }

  public override removeAllRenderables(): void {
    // Don't destroy frame axis renderables on clear() since `renderer.transformTree`
    // is left untouched
    // clear() empties the HUD right before this; put the adjustment notices back
    this.#hudFrameId = undefined;
    this.#updateHud();
  }

  public override settingsNodes(): SettingsTreeEntry[] {
    const config = this.renderer.config;
    const configTransforms = config.transforms;
    const handler = this.handleSettingsAction;
    const frameCount = this.renderer.coordinateFrameList.length;
    const editable = config.scene.transforms?.editable ?? DEFAULT_EDITABLE;
    const hasOffsets = Object.keys(this.#offsets.frames).length > 0;
    const keyboardFrames = this.renderer.coordinateFrameList.filter(
      ({ value }) => this.renderer.transformTree.frame(value)?.parent() != undefined,
    );
    const children: DocumentedNodes = {};

    let anyFrameVisible = false;
    let order = 1;
    // Looking up a label takes microseconds, and thousands of frames have a dozen each
    const translate = _.memoize(t);
    for (const { label, value: frameId } of this.renderer.coordinateFrameList) {
      const frameKey = `frame:${frameId}`;
      const tfConfig = this.#getRenderableSettingsWithDefaults(configTransforms[frameKey] ?? {});
      anyFrameVisible ||= tfConfig.visible;
      const frame = this.renderer.transformTree.frame(frameId);
      const offset = this.#offsetFor(frameId);
      const fields = this.#buildFrameFields(frame, offset, translate);
      tempTfPath[1] = frameKey;
      children[frameKey] = {
        label: offset ? `${label} (${t("threeDee:adjusted")})` : label,
        fields,
        actions: this.#frameActions(frame, offset, translate),
        visible: tfConfig.visible,
        order: order++,
        defaultExpansionState: "collapsed",
        error: this.renderer.settings.errors.errors.errorAtPath(tempTfPath),
      };
    }

    return [
      {
        path: ["transforms"],
        node: {
          label: `${t("threeDee:frames")}${frameCount > 0 ? ` (${frameCount})` : ""}`,
          help: t("threeDee:framesHelp"),
          visible: frameCount > 0 ? anyFrameVisible : undefined,
          actions: [
            { id: "show-all", type: "action", label: t("threeDee:showAll") },
            { id: "hide-all", type: "action", label: t("threeDee:hideAll") },
            ...(editable && this.#history.length > 0
              ? [
                  {
                    id: "undo-adjustment",
                    type: "action" as const,
                    label: t("threeDee:undoAdjustment"),
                  },
                ]
              : []),
            ...(editable && hasOffsets
              ? [
                  {
                    id: "reset-all-adjustments",
                    type: "action" as const,
                    label: t("threeDee:resetAllAdjustments"),
                  },
                ]
              : []),
          ],
          handler,
          children,
        },
      },
      {
        path: ["transformSettings"],
        node: {
          ...transformSettingsNode(config, {
            keyboardFrames,
            showOriginal: this.#offsets.showOriginal === true,
            hasOffsets,
            topics: this.renderer.transformTopicNames(),
            isStatic: (topic) => this.renderer.isStaticTransformTopic(topic),
          }),
          handler,
        },
      },
    ];
  }

  #settingsTime: bigint | undefined;
  #settingsTransformsVersion = -1;

  #throttledUpdateSettingsTree = _.throttle(() => {
    this.updateSettingsTree();
    /**
     * Chose .5s because it gives better performance than .1s and doesn't feel sluggish.
     * This doesn't conform to our principles around response times but I believe performance
     * is a bigger issue here than responsiveness. The longer time between updates also gives users
     * a chance read the numbers more clearly, though I don't think that's a big use case here.
     */
  }, 500);

  public override startFrame(
    currentTime: bigint,
    renderFrameId: string,
    fixedFrameId: string,
  ): void {
    // The transforms settings nodes show age/translation/rotation, which only change with
    // currentTime or the transform tree; skip rebuilding them for e.g. camera moves while paused
    const transformsVersion = this.renderer.transformTree.version;
    if (
      currentTime !== this.#settingsTime ||
      transformsVersion !== this.#settingsTransformsVersion
    ) {
      this.#settingsTime = currentTime;
      this.#settingsTransformsVersion = transformsVersion;
      this.#throttledUpdateSettingsTree();
    }

    super.startFrame(currentTime, renderFrameId, fixedFrameId);

    const axisScale = this.renderer.config.scene.transforms?.axisSize ?? DEFAULT_AXIS_SCALE;
    const axisLength = AXIS_LENGTH * axisScale;
    const fixedLabelSize = this.renderer.config.scene.transforms?.labelSize;
    const labelScale = this.renderer.config.scene.labelScaleFactor ?? DEFAULT_LABEL_SCALE_FACTOR;
    const showLabels = this.renderer.config.scene.transforms?.showLabel ?? true;
    const camera = this.renderer.cameraHandler.getActiveCamera();
    const canvasSize = this.renderer.input.canvasSize;
    // The camera may have moved since the last draw
    camera.updateWorldMatrix(true, false);
    const placedLabels = this.#placedLabels;
    placedLabels.length = 0;
    // Up on screen, which is down for the camera in a flipped image
    const cameraUp = tempUp
      .setFromMatrixColumn(camera.matrixWorld, 1)
      .normalize()
      .multiplyScalar(Math.sign(camera.projectionMatrix.elements[5]));

    // Update the lines and labels between coordinate frames
    // The frame with handles first: its label wins over those it covers
    const adjusted = this.renderables.get(this.#adjustedFrameId ?? "");
    const renderables = new Set([...(adjusted ? [adjusted] : []), ...this.renderables.values()]);
    for (const renderable of renderables) {
      // lines and labels are children of the renderable and won't render if the renderer isn't visible
      // so we can skip these updates
      if (!renderable.visible) {
        continue;
      }
      const line = renderable.userData.parentLine;
      const childFrame = this.renderer.transformTree.frame(renderable.userData.frameId);
      const parentFrame = childFrame?.parent();
      // NOTE: tempVecB should not be used until the label uses it below
      const worldPosition = tempVecB;
      renderable.getWorldPosition(worldPosition);
      // Lines require a parent renderable because they draw a line from the parent
      // frame origin to the child frame origin
      line.visible = false;
      if (parentFrame) {
        const parentRenderable = this.renderables.get(parentFrame.id);
        if (parentRenderable?.visible === true) {
          const parentWorldPosition = tempVec;
          parentRenderable.getWorldPosition(parentWorldPosition);
          const dist = parentWorldPosition.distanceTo(worldPosition);
          line.lookAt(parentWorldPosition);
          line.rotateY(-PI_2);
          line.scale.set(dist, 1, 1);
          line.visible = true;
        }
      }

      const { label, labelAspect, axis, frameId } = renderable.userData;
      const isPicked = frameId === this.#hoveredFrameId || renderable === adjusted;
      const pixels =
        canvasSize.height > 0
          ? pixelsPerMeter(camera, worldPosition, canvasSize.height)
          : undefined;
      // A frame under the cursor has the size it keeps when a click adds the rings
      const arrowLength =
        isPicked && pixels != undefined ? this.handleLength(pixels) / pixels : axisLength;
      axis.scale.setScalar(arrowLength / AXIS_LENGTH);
      label.visible = showLabels || isPicked;
      let labelSize = fixedLabelSize ?? 0;
      if (fixedLabelSize == undefined && canvasSize.height > 0) {
        // The same size on screen from anywhere
        labelSize = pixels == undefined ? 0 : LABEL_PX / pixels;
        label.visible &&= pixels != undefined;
        label.setLineHeight(labelSize);
      }
      // Right above what is drawn of the frame, whichever way its arrows point on screen
      let top = isPicked ? RING_RADIUS : 0;
      for (let i = 0; i < 3; i++) {
        top = Math.max(top, tempVec.setFromMatrixColumn(renderable.matrixWorld, i).dot(cameraUp));
      }
      worldPosition.addScaledVector(cameraUp, top * arrowLength + labelSize * labelScale * 0.9);
      if (fixedLabelSize == undefined && label.visible && pixels != undefined) {
        // Without the names that would cover others
        const height = LABEL_PX * labelScale;
        const box = screenBox(
          tempVec.copy(worldPosition),
          camera,
          canvasSize,
          labelAspect * height,
          height,
        );
        label.visible =
          isPicked ||
          this.#labelHighlights.has(frameId) ||
          !placedLabels.some((other) => boxesOverlap(box, other));
        if (label.visible) {
          placedLabels.push(box);
        }
      }
      // Transform worldPosition back to the local coordinate frame of the
      // renderable, which the label is a child of
      renderable.worldToLocal(worldPosition);
      label.position.set(worldPosition.x, worldPosition.y, worldPosition.z);
    }
  }

  /** How long the arrows of a frame with handles are, in CSS pixels: as before, if they fit */
  public handleLength(pixelsPerMeterThere: number): number {
    const { width, height } = this.renderer.input.canvasSize;
    const size = Math.min(width, height);
    const scale = this.renderer.config.scene.transforms?.axisSize ?? DEFAULT_AXIS_SCALE;
    return THREE.MathUtils.clamp(
      AXIS_LENGTH * scale * pixelsPerMeterThere,
      Math.min(MIN_HANDLE_PX, size * MIN_HANDLE_SHARE),
      size * MAX_HANDLE_SHARE,
    );
  }

  public override setColorScheme(
    colorScheme: "dark" | "light",
    backgroundColor: THREE.Color | undefined,
  ): void {
    this.#labelForegroundColor = colorScheme === "dark" ? 1 : 0;
    if (colorScheme === "dark") {
      this.#labelBackgroundColor.copy(DARK_LABEL_BACKGROUND);
    } else {
      this.#labelBackgroundColor.setRGB(1, 1, 1);
    }
    if (backgroundColor) {
      this.#labelForegroundColor =
        getLuminance(backgroundColor.r, backgroundColor.g, backgroundColor.b) > 0.5 ? 0 : 1;
      // Shown lighter than the scene, which keeps names readable. See DARK_LABEL_BACKGROUND
      this.#labelBackgroundColor.copy(backgroundColor);
    }

    for (const renderable of this.renderables.values()) {
      this.#updateLabelColors(renderable);
    }
  }

  #updateLabelColors(renderable: FrameAxisRenderable): void {
    const label = renderable.userData.label;
    const { frameId } = renderable.userData;
    const highlight =
      frameId === this.#hoveredFrameId || frameId === this.#adjustedFrameId
        ? PICKED_LABEL_COLOR
        : this.#labelHighlights.get(frameId);
    if (highlight != undefined) {
      // Converted once more than usual, see DARK_LABEL_BACKGROUND
      const color = stringToRgb(tempColor, highlight).convertSRGBToLinear().convertSRGBToLinear();
      label.setColor(0, 0, 0);
      label.setBackgroundColor(color.r, color.g, color.b, LABEL_BACKGROUND_OPACITY);
      return;
    }
    const foreground = this.#labelForegroundColor;
    label.setColor(foreground, foreground, foreground);
    const background = this.#labelBackgroundColor;
    label.setBackgroundColor(background.r, background.g, background.b, LABEL_BACKGROUND_OPACITY);
  }

  /** Color the labels of these frames (frame id -> CSS color); all others get the default */
  public setLabelHighlights(highlights: ReadonlyMap<string, string>): void {
    const changed = new Set([...this.#labelHighlights.keys(), ...highlights.keys()]);
    this.#labelHighlights = highlights;
    for (const frameId of changed) {
      const renderable = this.renderables.get(frameId);
      if (renderable) {
        this.#updateLabelColors(renderable);
      }
    }
    this.renderer.queueAnimationFrame();
  }

  /** The frame whose axes or label `object` belongs to; not the line to its parent */
  public frameIdOf(object: THREE.Object3D | undefined): string | undefined {
    for (let current = object; current; current = current.parent ?? undefined) {
      if (current instanceof FrameAxisRenderable) {
        return this.renderables.get(current.userData.frameId) === current
          ? current.userData.frameId
          : undefined;
      }
      if (
        current.parent instanceof FrameAxisRenderable &&
        current === current.parent.userData.parentLine
      ) {
        return undefined;
      }
    }
    return undefined;
  }

  /** The frame with its origin closest to `cursor` (CSS pixels), at most `maxDistance` away */
  public frameNear(cursor: THREE.Vector2, maxDistance: number): string | undefined {
    const camera = this.renderer.cameraHandler.getActiveCamera();
    const { width, height } = this.renderer.input.canvasSize;
    let nearest: string | undefined;
    let nearestDistance = maxDistance;
    for (const [frameId, renderable] of this.renderables) {
      if (!renderable.visible) {
        continue;
      }
      const { x, y, z } = renderable.getWorldPosition(tempVec).project(camera);
      const distance = Math.hypot(
        ((x + 1) * width) / 2 - cursor.x,
        ((1 - y) * height) / 2 - cursor.y,
      );
      if (Math.abs(z) <= 1 && distance <= nearestDistance) {
        nearest = frameId;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  #setLabelSize(size: number): void {
    for (const renderable of this.renderables.values()) {
      renderable.userData.label.setLineHeight(size);
    }
  }

  public setAxisScale(scale: number): void {
    for (const renderable of this.renderables.values()) {
      this.#styleAxis(renderable, scale);
    }
  }

  /** Handles take the place of this frame's own axes, and the other frames step back */
  public setAdjustedFrame(frameId: string | undefined): void {
    if (frameId === this.#adjustedFrameId) {
      return;
    }
    const changed = [this.#adjustedFrameId, frameId];
    this.#adjustedFrameId = frameId;
    for (const id of changed) {
      const renderable = this.renderables.get(id ?? "");
      if (renderable) {
        this.#updateLabelColors(renderable);
      }
    }
    this.setAxisScale(this.renderer.config.scene.transforms?.axisSize ?? DEFAULT_AXIS_SCALE);
    // The labels of this frame may be placed already
    this.renderer.queueAnimationFrame();
  }

  /** Makes this frame stand out and shows its name, as the one that a click picks */
  public setHoveredFrame(frameId: string | undefined): void {
    if (frameId === this.#hoveredFrameId) {
      return;
    }
    const changed = [this.#hoveredFrameId, frameId];
    this.#hoveredFrameId = frameId;
    const scale = this.renderer.config.scene.transforms?.axisSize ?? DEFAULT_AXIS_SCALE;
    for (const id of changed) {
      const renderable = this.renderables.get(id ?? "");
      if (renderable) {
        this.#styleAxis(renderable, scale);
        this.#updateLabelColors(renderable);
      }
    }
    this.renderer.queueAnimationFrame();
  }

  #styleAxis({ userData: { axis, frameId } }: FrameAxisRenderable, scale: number): void {
    const isHovered = frameId === this.#hoveredFrameId;
    const isAside = this.#adjustedFrameId != undefined && !isHovered;
    axis.visible = frameId !== this.#adjustedFrameId;
    axis.scale.set(scale, scale, scale);
    axis.setOpacity(isAside ? ASIDE_OPACITY : 1);
  }

  #setLineWidth(width: number): void {
    this.#lineMaterial.linewidth = width;
  }

  #setLineColor(color: string): void {
    stringToRgb(this.#lineMaterial.color, color).convertSRGBToLinear();
  }

  public override handleSettingsAction = (action: SettingsTreeAction): void => {
    if (action.action === "reorder-node") {
      return;
    }
    const path = action.payload.path;

    // eslint-disable-next-line @digitalis/no-boolean-parameters
    const toggleFrameVisibility = (value: boolean) => {
      for (const renderable of this.renderables.values()) {
        renderable.userData.settings.visible = value;
      }

      this.renderer.updateConfig((draft) => {
        for (const frameId of this.renderables.keys()) {
          const frameKey = `frame:${frameId}`;
          draft.transforms[frameKey] = { ...draft.transforms[frameKey], visible: value };
        }
      });

      this.updateSettingsTree();
    };

    if (action.action === "perform-node-action") {
      if (action.payload.id === "show-all") {
        // Show all frames
        toggleFrameVisibility(true);
      } else if (action.payload.id === "hide-all") {
        // Hide all frames
        toggleFrameVisibility(false);
      } else if (action.payload.id === "undo-adjustment") {
        this.#undo();
      } else if (action.payload.id === "reset-all-adjustments") {
        this.#setOffsets({ ...this.#offsets, frames: {} });
      } else if (path.length === 2 && path[1]!.startsWith("frame:")) {
        this.#handleFrameAction(action.payload.id, path[1]!.replace(/^frame:/, ""));
      }
      return;
    }

    if (path.length === 2 && path[0] === "transforms" && path[1] === "visible") {
      if (typeof action.payload.value === "boolean") {
        toggleFrameVisibility(action.payload.value);
      }
      return;
    }

    if (path[0] === "transformSettings") {
      this.#handleTransformSetting(path.slice(1), action.payload.value);
      return;
    }

    if (path.length !== 3) {
      return; // Doesn't match the pattern of ["transforms", `frame:${frameId}`, field]
    }

    const frameKey = path[1]!;
    const frameId = frameKey.replace(/^frame:/, "");
    if (path[2] === "parent") {
      const value = action.payload.value;
      const parent = typeof value === "string" && value !== "" ? value : undefined;
      const offset = this.#offsetFor(frameId);
      this.#editFrame(
        frameId,
        parent == undefined
          ? undefined
          : { xyz: offset?.xyz ?? [0, 0, 0], rpy: offset?.rpy ?? [0, 0, 0], parent },
      );
      return;
    }
    if (this.#handleOffsetField(frameId, path[2]!, action.payload.value)) {
      return;
    }

    this.saveSetting(path, action.payload.value);

    // Update the renderable
    const renderable = this.renderables.get(frameId);
    if (renderable) {
      const settings = this.renderer.config.transforms[frameKey];
      renderable.userData.settings = this.#getRenderableSettingsWithDefaults(settings ?? {});

      this.#updateFrameAxis(renderable);
    }
  };

  #handleTransformSetting([setting, topic]: readonly string[], value: unknown): void {
    if (setting == undefined) {
      return;
    }
    if (setting === "staticTopics") {
      if (topic != undefined) {
        this.renderer.setStaticTransformTopic(topic, { isStatic: value === true });
        this.updateSettingsTree();
      }
      return;
    }

    if (setting === "showOriginal") {
      this.#setShowOriginal({ showOriginal: value === true });
      return;
    }

    this.saveSetting(
      ["scene", "transforms", setting],
      setting === "keyboardFrame" && value === "" ? undefined : value,
    );

    if (setting === "editable" || setting === "keyboardFrame") {
      this.#updateFrameAxes();
      this.#updateHud();
    } else if (setting === "labelSize") {
      const labelSize = value as number | undefined;
      this.#setLabelSize(labelSize ?? 0);
    } else if (setting === "axisSize") {
      const axisScale = value as number | undefined;
      this.setAxisScale(axisScale ?? DEFAULT_AXIS_SCALE);
    } else if (setting === "lineWidth") {
      const lineWidth = value as number | undefined;
      this.#setLineWidth(lineWidth ?? DEFAULT_LINE_WIDTH_PX);
    } else if (setting === "lineColor") {
      const lineColor = value as string | undefined;
      this.#setLineColor(lineColor ?? DEFAULT_LINE_COLOR_STR);
    }
  }

  #getRenderableSettingsWithDefaults(
    partialDefinedSettings: Partial<LayerSettingsTransform>,
  ): LayerSettingsTransform {
    return { ...this.#defaultRenderableSettings, ...partialDefinedSettings };
  }

  #handleTransformTreeUpdated = (): void => {
    // A cleared tree (seek, new source) lost the attached frames' transforms
    this.#syncAttachedFrames();
    this.#reportUnattachedFrames();
    for (const frameId of this.renderer.transformTree.frames().keys()) {
      this.#addFrameAxis(frameId);
    }
    // Frames are re-created after a clear (e.g. backward seek); give them their offsets again
    const hasShared =
      this.#offsets.showOriginal === true || Object.keys(this.#offsets.frames).length > 0;
    if (this.renderer.config.scene.transforms?.editable === true || hasShared) {
      this.#updateFrameAxes();
    }
    this.updateSettingsTree();
  };

  #addFrameAxis(frameId: string): void {
    if (this.renderables.has(frameId)) {
      return;
    }

    const config = this.renderer.config;
    const frame = this.renderer.transformTree.frame(frameId);
    if (!frame) {
      throw new Error(`CoordinateFrame "${frameId}" was not created`);
    }

    // Text label
    const text = frame.displayName();
    const label = this.renderer.labelPool.acquire();
    label.setBillboard(true);
    label.setText(text);
    label.setLineHeight(config.scene.transforms?.labelSize ?? 0);
    label.material.depthTest = false;
    label.pickingMaterial.depthTest = false;
    label.mesh.renderOrder = LABEL_RENDER_ORDER;
    const { width, height } = this.renderer.labelPool.fontManager.layout(text);

    // Set the initial settings from default values merged with any user settings
    const frameKey = `frame:${frameId}`;
    const userSettings = config.transforms[frameKey];
    const settings = this.#getRenderableSettingsWithDefaults(userSettings ?? {});

    // Parent line
    const parentLine = new Line2(this.#lineGeometry, this.#lineMaterial);
    parentLine.castShadow = true;
    parentLine.receiveShadow = false;
    parentLine.userData.pickingMaterial = this.#linePickingMaterial;

    // Three arrow axis
    const axis = new Axis(frameId, this.renderer);
    const axisScale = config.scene.transforms?.axisSize ?? DEFAULT_AXIS_SCALE;

    // Create a scene graph object to hold the axis, a text label, and a line to
    // the parent frame
    const renderable = new FrameAxisRenderable(frameId, this.renderer, {
      receiveTime: 0n,
      messageTime: 0n,
      frameId,
      pose: makePose(),
      settingsPath: ["transforms", frameKey],
      settings,
      axis,
      label,
      labelAspect: height > 0 ? width / height : 0,
      parentLine,
    });
    renderable.add(axis);
    renderable.add(label);
    renderable.add(parentLine);

    this.add(renderable);
    this.renderables.set(frameId, renderable);
    this.#styleAxis(renderable, axisScale);
    this.#updateLabelColors(renderable);

    this.#updateFrameAxis(renderable);
  }

  /** The frame's transform and offset now, or undefined for a frame without a parent */
  public adjustment(frameId: string): FrameAdjustment | undefined {
    const frame = this.renderer.transformTree.frame(frameId);
    const parent = frame?.parent()?.id;
    if (parent == undefined) {
      return undefined;
    }
    const offset = this.#offsetFor(frameId);
    const recorded = this.#recorded(frame);
    return {
      parent,
      offset,
      recorded,
      result: recorded && applyOffset(recorded.position, recorded.rotation, offset),
    };
  }

  /**
   * Sets a frame's offset. With `isNewStep: false` it joins the last undo step, as in a drag. Left out,
   * edits in quick succession are one step, such as the digits of a typed number.
   */
  public adjustFrame(
    frameId: string,
    offset: FrameOffset | undefined,
    { isNewStep, isDragging }: { isNewStep?: boolean; isDragging?: boolean } = {},
  ): void {
    if (isNewStep === true) {
      this.#lastHistoryTime = 0;
    }
    this.#editFrame(frameId, offset, { recordHistory: isNewStep, isDragging });
    if (isNewStep != undefined) {
      // The next edit is a step of its own, however soon it comes
      this.#lastHistoryTime = 0;
    }
  }

  public canUndoAdjustment(): boolean {
    return this.#history.length > 0;
  }

  public undoAdjustment(): void {
    this.#undo();
  }

  /** Takes the last edit back for good, as when a drag is canceled */
  public cancelAdjustment(): void {
    this.#undo();
    this.#undone = [];
  }

  public isShowingOriginal(): boolean {
    return this.#offsets.showOriginal === true;
  }

  public setShowOriginal(options: { showOriginal: boolean }): void {
    this.#setShowOriginal(options);
  }

  public rotationConvention(): RotationConvention {
    return this.#convention();
  }

  #convention(): RotationConvention {
    return this.renderer.config.scene.transforms?.rotationConvention ?? DEFAULT_ROTATION_CONVENTION;
  }

  /** Offset in effect for a frame: layout-wide, or a legacy per-panel one while editable */
  #offsetFor(frameId: string): FrameOffset | undefined {
    const shared = frameOffset(this.#offsets, frameId);
    if (shared) {
      return shared;
    }
    if (!(this.renderer.config.scene.transforms?.editable ?? DEFAULT_EDITABLE)) {
      return undefined;
    }
    const settings = this.renderer.config.transforms[`frame:${frameId}`];
    const xyz = getOffset(settings?.xyzOffset);
    const rpy = getOffset(settings?.rpyCoefficient);
    return xyz || rpy ? { xyz: xyz ?? [0, 0, 0], rpy: rpy ?? [0, 0, 0] } : undefined;
  }

  /** Recorded transform (parent_T_child) at the current time, without any offset */
  #recorded(frame: CoordinateFrame | undefined): { position: Vec3; rotation: Quat } | undefined {
    const currentTime = this.renderer.currentTime;
    if (!(frame?.findClosestTransforms(tempLower, tempUpper, currentTime, MAX_DURATION) ?? false)) {
      return undefined;
    }
    // A preloaded history can hold transforms after currentTime too, so interpolate
    const transform = tempRecorded;
    CoordinateFrame.InterpolateTransform(transform, tempLower, tempUpper, currentTime);
    return {
      position: [...transform.position()] as Vec3,
      rotation: [...transform.rotation()] as Quat,
    };
  }

  #buildFrameFields(
    frame: CoordinateFrame | undefined,
    offset: FrameOffset | undefined,
    translate: typeof t,
  ): DocumentedFields {
    const parentFrameId = frame?.parent()?.id;
    const config = this.renderer.config;
    // A root frame, or one attached in the settings, gets a parent the user picks
    const attachable =
      frame != undefined &&
      (parentFrameId == undefined || this.#attached.get(frame.id) === parentFrameId);
    const parentOptions = attachable
      ? this.renderer.coordinateFrameList.filter(({ value }) => value !== frame.id)
      : undefined;
    if (!frame || parentFrameId == undefined) {
      return frameFields(
        { parentFrameId: undefined, age: undefined, historySize: 0, parentOptions },
        config,
        undefined,
        translate,
      );
    }

    const step = ADJUST_STEPS[config.scene.transforms?.adjustStep ?? DEFAULT_ADJUST_STEP];
    const convention = this.#convention();
    const currentTime = this.renderer.currentTime;
    const recorded = this.#recorded(frame);
    let ageValue: string | undefined;
    if (recorded) {
      const transformTime = tempLower[0];
      ageValue =
        transformTime < currentTime ? formatShortDuration(currentTime - transformTime) : "0 ns";
    }
    // Unadjusted frames show one Translation/Rotation pair, editable when adjusting is on. Only
    // adjusted frames need the full Recorded / Offset / Result breakdown.
    const result = recorded ? applyOffset(recorded.position, recorded.rotation, offset) : undefined;
    const rpy = (rotation: Quat) =>
      roundVec3(quatToEulerDegrees(rotation, convention), PRECISION_ADJUST_DEGREES);

    return frameFields(
      {
        parentFrameId,
        age: ageValue,
        historySize: frame.transformsSize(),
        parentOptions,
        // An attached frame's recorded transform is the identity: the offset is the transform
        adjusted: attachable
          ? undefined
          : offset && {
              recordedXyz: recorded ? roundVec3(recorded.position, PRECISION_DISTANCE) : undefined,
              recordedRpy: recorded ? rpy(recorded.rotation) : undefined,
              offsetXyz: offset.xyz,
              offsetRpy: roundVec3(
                convertEulerDegrees(offset.rpy, "intrinsic", convention),
                PRECISION_ADJUST_DEGREES,
              ),
            },
        resultXyz: result ? roundVec3(result.position, PRECISION_DISTANCE) : undefined,
        resultRpy: result ? rpy(result.rotation) : undefined,
      },
      config,
      step,
      translate,
    );
  }

  #frameActions(
    frame: CoordinateFrame | undefined,
    offset: FrameOffset | undefined,
    translate: typeof t,
  ): SettingsTreeNodeAction[] | undefined {
    if (frame?.parent() == undefined) {
      return undefined;
    }
    const editable = this.renderer.config.scene.transforms?.editable ?? DEFAULT_EDITABLE;
    const actions: SettingsTreeNodeAction[] = [];
    if (editable) {
      actions.push({
        type: "action",
        id: "adjust-with-keyboard",
        label: translate("threeDee:adjustWithKeyboard"),
      });
      if (offset) {
        actions.push({
          type: "action",
          id: "reset-adjustment",
          label: translate("threeDee:resetAdjustment"),
        });
      }
      actions.push({ type: "divider" });
    }
    actions.push(
      { type: "action", id: "copy-urdf", label: translate("threeDee:copyAsUrdf") },
      {
        type: "action",
        id: "copy-static-transform-publisher",
        label: translate("threeDee:copyAsStaticTransformPublisher"),
      },
      { type: "action", id: "copy-yaml", label: translate("threeDee:copyAsYaml") },
    );
    return actions;
  }

  #handleFrameAction(actionId: string, frameId: string): void {
    if (actionId === "adjust-with-keyboard") {
      this.saveSetting(["scene", "transforms", "keyboardFrame"], frameId);
      this.#updateHud();
      return;
    }
    if (actionId === "reset-adjustment") {
      // An attached frame keeps its parent, at the parent's origin
      const parent = this.#offsetFor(frameId)?.parent;
      this.#editFrame(
        frameId,
        parent == undefined ? undefined : { xyz: [0, 0, 0], rpy: [0, 0, 0], parent },
      );
      return;
    }
    const frame = this.renderer.transformTree.frame(frameId);
    const parentId = frame?.parent()?.id;
    const recorded = this.#recorded(frame);
    if (parentId == undefined || !recorded) {
      return;
    }
    const { position, rotation } = applyOffset(
      recorded.position,
      recorded.rotation,
      this.#offsetFor(frameId),
    );
    const format =
      actionId === "copy-urdf"
        ? formatUrdfJoint
        : actionId === "copy-static-transform-publisher"
          ? formatStaticTransformPublisher
          : actionId === "copy-yaml"
            ? formatYaml
            : undefined;
    if (format) {
      void clipboard.copy(format(parentId, frameId, position, rotation));
    }
  }

  /** Handles edits of offset and result fields. Returns false for other fields */
  #handleOffsetField(frameId: string, field: string, value: unknown): boolean {
    if (!["xyzOffset", "rpyCoefficient", "resultXyz", "resultRpy"].includes(field)) {
      return false;
    }
    const input = value as Readonly<[number | undefined, number | undefined, number | undefined]>;
    const vec: Vec3 = [input[0] ?? 0, input[1] ?? 0, input[2] ?? 0];
    const offset = this.#offsetFor(frameId) ?? { xyz: [0, 0, 0], rpy: [0, 0, 0] };

    if (field === "xyzOffset") {
      this.#editFrame(frameId, { ...offset, xyz: vec });
    } else if (field === "rpyCoefficient") {
      // Typed in the panel's convention, stored as intrinsic XYZ
      this.#editFrame(frameId, {
        ...offset,
        rpy: convertEulerDegrees(vec, this.#convention(), "intrinsic"),
      });
    } else {
      const recorded = this.#recorded(this.renderer.transformTree.frame(frameId));
      if (!recorded) {
        return true;
      }
      const result = applyOffset(recorded.position, recorded.rotation, offset);
      const resultXyz = field === "resultXyz" ? vec : result.position;
      const resultRpy =
        field === "resultRpy"
          ? convertEulerDegrees(vec, this.#convention(), "intrinsic")
          : quatToRpyDegrees(result.rotation);
      const next = offsetForResult(recorded.position, recorded.rotation, resultXyz, resultRpy);
      // Keep the untouched half exactly as it was instead of a recomputed approximation
      this.#editFrame(
        frameId,
        field === "resultXyz" ? { ...offset, xyz: next.xyz } : { ...offset, rpy: next.rpy },
      );
    }
    return true;
  }

  #editFrame(
    frameId: string,
    offset: FrameOffset | undefined,
    options?: { recordHistory?: boolean; isDragging?: boolean },
  ): void {
    // A legacy per-panel offset moves into the layout-wide offsets on its first edit. While not
    // editable it isn't applied, so it isn't part of the edited offset and stays.
    const frameKey = `frame:${frameId}`;
    const settings = this.renderer.config.transforms[frameKey];
    if (
      (this.renderer.config.scene.transforms?.editable ?? DEFAULT_EDITABLE) &&
      (settings?.xyzOffset != undefined || settings?.rpyCoefficient != undefined)
    ) {
      // Before the edit, so undoing it brings the old offset back
      this.#offsets = withFrameOffset(this.#offsets, frameId, this.#offsetFor(frameId));
      this.renderer.updateConfig((draft) => {
        const draftSettings = draft.transforms[frameKey];
        if (draftSettings) {
          delete draftSettings.xyzOffset;
          delete draftSettings.rpyCoefficient;
        }
      });
    }
    this.#setOffsets(withFrameOffset(this.#offsets, frameId, offset), options);
  }

  #setOffsets(
    next: TransformOffsets,
    {
      recordHistory = true,
      isDragging = false,
    }: { recordHistory?: boolean; isDragging?: boolean } = {},
  ): void {
    if (recordHistory) {
      this.#undone = [];
      const now = Date.now();
      if (now - this.#lastHistoryTime > UNDO_COALESCE_MS) {
        this.#history.push(this.#offsets);
        if (this.#history.length > MAX_UNDO_STEPS) {
          this.#history.shift();
        }
      }
      this.#lastHistoryTime = now;
    }
    this.#published.push({ value: next, time: Date.now() });
    this.#applyOffsets(next, { isDragging });
    this.renderer.emit("setVariable", TRANSFORM_OFFSETS_VARIABLE, next, this.renderer);
  }

  #applyOffsets(next: TransformOffsets, { isDragging = false } = {}): void {
    this.#offsets = next;
    this.#syncAttachedFrames();
    this.#updateFrameAxes();
    this.#updateHud();
    // A drag changes the offset with every frame; startFrame updates the settings now and then
    if (!isDragging) {
      this.updateSettingsTree();
    }
    this.renderer.queueAnimationFrame();
  }

  #setShowOriginal({ showOriginal }: { showOriginal: boolean }): void {
    const { showOriginal: _old, ...rest } = this.#offsets;
    this.#setOffsets(showOriginal ? { ...rest, showOriginal } : rest, { recordHistory: false });
  }

  #undo(): void {
    this.#stepHistory(this.#history, this.#undone);
  }

  #redo(): void {
    this.#stepHistory(this.#undone, this.#history);
  }

  /** Goes to the newest state of `from` and keeps the current one in `to` */
  #stepHistory(from: TransformOffsets[], to: TransformOffsets[]): void {
    if (this.isDragging) {
      return;
    }
    const target = from.pop();
    if (target) {
      to.push(this.#offsets);
      this.#lastHistoryTime = 0;
      // Undo and redo restore adjustments, not the A/B comparison state
      const { showOriginal: _old, ...frames } = target;
      this.#setOffsets(
        this.#offsets.showOriginal === true ? { ...frames, showOriginal: true } : frames,
        { recordHistory: false },
      );
    }
  }

  #handleVariablesChange = (): void => {
    const next = parseTransformOffsets(this.renderer.variables.get(TRANSFORM_OFFSETS_VARIABLE));
    const now = Date.now();
    this.#published = this.#published.filter(({ time }) => now - time <= ECHO_TIMEOUT_MS);
    const index = this.#published.findLastIndex(({ value }) => _.isEqual(value, next));
    if (index >= 0 && index < this.#published.length - 1) {
      // A late echo of an older edit of ours; the newer value is already applied
      this.#published = this.#published.slice(index + 1);
      return;
    }
    // Our latest value came back, or another panel wrote: apply whatever is newest
    this.#published = [];
    if (!_.isEqual(next, this.#offsets)) {
      this.#undone = [];
      this.#applyOffsets(next);
    }
  };

  #handleKeyDown = (event: KeyboardEvent): void => {
    // Only the panel under the pointer reacts; focus alone would let two panels handle one key
    const forThisPanel = this.renderer.gl.domElement.parentElement?.matches(":hover") === true;
    if (!forThisPanel || event.defaultPrevented || isTyping(event)) {
      return;
    }

    const transforms = this.renderer.config.scene.transforms;
    const editable = transforms?.editable ?? DEFAULT_EDITABLE;
    const key = event.key;

    if (isThreeDeeShortcut("3d.toggleOriginal", event)) {
      const hasOffsets = Object.keys(this.#offsets.frames).length > 0;
      if (editable || hasOffsets || this.#offsets.showOriginal === true) {
        this.#setShowOriginal({ showOriginal: this.#offsets.showOriginal !== true });
        consume(event);
      }
      return;
    }
    if ((editable || this.isAdjusting) && isThreeDeeShortcut("3d.undoOffset", event)) {
      if (this.#history.length > 0) {
        this.#undo();
        consume(event);
      }
      return;
    }
    if ((editable || this.isAdjusting) && isThreeDeeShortcut("3d.redoOffset", event)) {
      if (this.#undone.length > 0) {
        this.#redo();
        consume(event);
      }
      return;
    }
    if (!editable) {
      return;
    }

    const frameId = transforms?.keyboardFrame;
    // NUDGE_KEYS maps each key to an axis; the declaration decides which of them are bound
    if (
      !isThreeDeeShortcut("3d.nudgeFrame", event) ||
      frameId == undefined ||
      !NUDGE_KEYS.has(key)
    ) {
      return;
    }
    const step = ADJUST_STEPS[transforms?.adjustStep ?? DEFAULT_ADJUST_STEP];
    const rotate = event.altKey;
    const amount = (rotate ? step.degrees : step.meters) * (event.shiftKey ? 10 : 1);
    const recorded = this.#recorded(this.renderer.transformTree.frame(frameId));
    if (!recorded) {
      return;
    }
    // Step the result values the user reads in the settings, not the offset: pitch 60 -> 60.1
    const offset = this.#offsetFor(frameId) ?? { xyz: [0, 0, 0], rpy: [0, 0, 0] };
    const result = applyOffset(recorded.position, recorded.rotation, offset);
    const convention = this.#convention();
    const next = nudge(
      { xyz: result.position, rpy: quatToEulerDegrees(result.rotation, convention) },
      key as NudgeKey,
      { rotate, amount },
    );
    const nextOffset = offsetForResult(
      recorded.position,
      recorded.rotation,
      next.xyz,
      convertEulerDegrees(next.rpy, convention, "intrinsic"),
    );
    this.#editFrame(
      frameId,
      rotate ? { ...offset, rpy: nextOffset.rpy } : { ...offset, xyz: nextOffset.xyz },
    );
    consume(event);
  };

  #updateHud(): void {
    const hud = this.renderer.hud;
    const transforms = this.renderer.config.scene.transforms;
    const frameId =
      (transforms?.editable ?? DEFAULT_EDITABLE) ? transforms?.keyboardFrame : undefined;
    if (frameId !== this.#hudFrameId) {
      this.#hudFrameId = frameId;
      hud.removeHUDItem(KEYBOARD_HUD_ID);
      if (frameId != undefined) {
        hud.addHUDItem({
          id: KEYBOARD_HUD_ID,
          group: FrameAxes.extensionId,
          displayType: "notice",
          getMessage: () => t("threeDee:keyboardHud", { frame: frameId }),
        });
      }
    }
    hud.displayIfTrue(this.#offsets.showOriginal === true, {
      id: ORIGINAL_HUD_ID,
      group: FrameAxes.extensionId,
      displayType: "notice",
      getMessage: () => t("threeDee:showingOriginalHud"),
    });
  }

  /**
   * Shares frames that nothing connects (no parent, no children), e.g. a sensor whose frame_id
   * no transform mentions, so the Transform Tree panel can offer to attach them
   */
  #reportUnattachedFrames(): void {
    const frames = this.renderer.transformTree.frames();
    const parents = new Set<string>();
    for (const frame of frames.values()) {
      const parentId = frame.parent()?.id;
      if (parentId != undefined) {
        parents.add(parentId);
      }
    }
    const unattached = [...frames.values()]
      .filter((frame) => frame.parent() == undefined && !parents.has(frame.id))
      .map((frame) => frame.id)
      .sort();
    useUnattachedFramesStore.getState().report(this.#panelKey, unattached);
  }

  /** Adds and removes the static transforms of frames attached to a parent in the settings */
  #syncAttachedFrames(): void {
    for (const [child, parent] of this.#attached) {
      if (frameOffset(this.#offsets, child)?.parent !== parent) {
        this.#attached.delete(child);
        this.renderer.removeTransform(child, parent, 0n);
        // Removing the transform prunes frames left without history; they are still in the data
        this.renderer.addCoordinateFrame(child);
        this.renderer.addCoordinateFrame(parent);
      }
    }
    const tree = this.renderer.transformTree;
    for (const [child, { parent }] of Object.entries(this.#offsets.frames)) {
      // A parent from the recording wins; the identity carries the offset, like a recorded one
      if (parent == undefined || tree.frame(child)?.latestParent() != undefined) {
        continue;
      }
      this.#attached.set(child, parent);
      const result = this.renderer.addTransform(
        parent,
        child,
        0n,
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 0, w: 1 },
        ["transforms", `frame:${child}`],
      );
      if (result === AddTransformResult.CYCLE_DETECTED) {
        this.#attached.delete(child);
      }
    }
  }

  #updateFrameAxes(): void {
    for (const renderable of this.renderables.values()) {
      this.#updateFrameAxis(renderable);
    }
  }

  #updateFrameAxis(renderable: FrameAxisRenderable): void {
    const frameId = renderable.userData.frameId;
    // Don't re-create frames that were cleared and haven't come back yet
    const frame = this.renderer.transformTree.frame(frameId);
    if (!frame) {
      return;
    }

    // Layout-wide offsets apply in every panel, unless comparing against the original
    const shared = frameOffset(this.#offsets, frameId);
    const tree = this.renderer.transformTree;
    if (this.#offsets.showOriginal === true || shared) {
      const showOriginal = this.#offsets.showOriginal === true;
      setFrameOffsets(
        tree,
        frame,
        shared && !showOriginal ? shared.xyz : undefined,
        shared && !showOriginal ? shared.rpy : undefined,
      );
      return;
    }

    // Legacy per-panel offsets (and URDF manual joints) only apply while editable
    const editable = this.renderer.config.scene.transforms?.editable ?? DEFAULT_EDITABLE;
    if (!editable) {
      setFrameOffsets(tree, frame, undefined, undefined);
      return;
    }

    const frameKey = `frame:${renderable.userData.frameId}`;
    setFrameOffsets(
      tree,
      frame,
      getOffset(this.renderer.config.transforms[frameKey]?.xyzOffset),
      getOffset(this.renderer.config.transforms[frameKey]?.rpyCoefficient),
    );
  }
}
/**
 * Sets a frame's offsets. Changed offsets bump the transform tree's version, like a new transform,
 * so readers that cache resolved poses (e.g. decay histories) recompute them.
 */
export function setFrameOffsets(
  tree: TransformTree,
  frame: CoordinateFrame,
  position: CoordinateFrame["offsetPosition"],
  eulerDegrees: CoordinateFrame["offsetEulerDegrees"],
): void {
  const same = (a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined) =>
    a === b ||
    (a != undefined && b != undefined && a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);
  if (!same(frame.offsetPosition, position) || !same(frame.offsetEulerDegrees, eulerDegrees)) {
    tree.version++;
  }
  frame.offsetPosition = position;
  frame.offsetEulerDegrees = eulerDegrees;
}

function createLineGeometry(): LineGeometry {
  const lineGeometry = new LineGeometry();
  lineGeometry.setPositions([0, 0, 0, 1, 0, 0]);
  return lineGeometry;
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
}

function roundVec3(v: Readonly<Vec3>, precision: number): Vec3 {
  return [round(v[0], precision), round(v[1], precision), round(v[2], precision)];
}

const MS_TENTH_NS = BigInt(1e5);
const MS_NS = BigInt(1e6);
const SEC_NS = BigInt(1e9);
const MIN_NS = BigInt(6e10);
const HOUR_NS = BigInt(3.6e12);

function formatShortDuration(duration: Duration): string {
  const absDuration = abs(duration);
  if (absDuration < MS_TENTH_NS) {
    return `${duration} ns`;
  } else if (absDuration < SEC_NS) {
    return `${Number(duration / MS_NS).toFixed(1)} ms`;
  } else if (absDuration < MIN_NS) {
    return `${Number(duration / SEC_NS).toFixed(1)} s`;
  } else if (absDuration < HOUR_NS) {
    return `${Number(duration / MIN_NS).toFixed(1)} min`;
  } else {
    return `${Number(duration / HOUR_NS).toFixed(1)} hr`;
  }
}

function abs(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function round(x: number, precision: number): number {
  return Number(x.toFixed(precision));
}

function getOffset(
  maybeOffset: Readonly<[number | undefined, number | undefined, number | undefined]> | undefined,
): THREE.Vector3Tuple | undefined {
  if (!maybeOffset) {
    return undefined;
  }
  const [x = 0, y = 0, z = 0] = maybeOffset;
  if (x === 0 && y === 0 && z === 0) {
    return undefined;
  }
  return [x, y, z];
}
