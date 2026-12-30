// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import type { Renderer } from "../Renderer";
import { SceneExtension } from "../SceneExtension";
import { isThreeDeeShortcut } from "../shortcuts";
import { AnyFrameId, CoordinateFrame } from "../transforms";
import {
  FrameOffset,
  movedOffset,
  Quat,
  rotatedOffset,
  AxisIndex,
} from "../transforms/transformOffsets";
import { AXIS_COLORS } from "./Axis";
import { type FrameAxes, pixelsPerMeter } from "./FrameAxes";
import {
  distanceAlongAxis,
  distanceToPolyline,
  RingDrag,
  type ScreenPoint,
} from "./frameHandleGeometry";
import { frameTransform } from "./measure/geometry";

/** Sizes on screen, in CSS pixels */
const RING_RADIUS = 76;
/** The arrows meet in the middle, so they can be grabbed only from here on */
const ARROW_START = 30;
const ARROW_END = 128;
const HEAD_LENGTH = 24;
const HEAD_RADIUS = 9;
const LINE_RADIUS = 2.25;
/** The handles shrink in panels smaller than this */
const FULL_SIZE_CANVAS = 340;

const GRAB_RADIUS = 9;
/** A fingertip covers more than a mouse pointer */
const TOUCH_GRAB_RADIUS = 22;
/** A press that moves less than this is a tap, which changes nothing */
const DRAG_START = 3;
const TOUCH_DRAG_START = 8;

/** An arrow that points this straight at the camera (cosine) can't be dragged along */
const MAX_ARROW_FACING = 0.98;
const MAX_STEP_METERS = 0.001;
const STEP_DEGREES = 0.1;

const RING_POINTS = 72;
const ARROW_POINTS = 12;
/** Drawn after the rest of the scene */
const LATE_RENDER_ORDER = 9999999;
const ACTIVE_COLOR = new THREE.Color(0xffd54a);
const REST_OPACITY = 1;
const ASIDE_OPACITY = 0.2;

const AXES: readonly AxisIndex[] = [0, 1, 2];
const X_AXIS = new THREE.Vector3(1, 0, 0);
const UNIT_AXES = [X_AXIS, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)] as const;

export type FrameHandle = { kind: "move" | "rotate"; axis: AxisIndex };

type HandleMeshes = {
  handle: FrameHandle;
  material: THREE.MeshBasicMaterial;
  group: THREE.Group;
  /** The arrow's parts, which follow its length */
  shaft?: THREE.Mesh;
  head?: THREE.Mesh;
};

type Press = {
  pointerId: number;
  isTouch: boolean;
  handle: FrameHandle;
  frameId: string;
  start: THREE.Vector2;
  /** Set once the pointer moved far enough to be a drag */
  drag?: {
    /** Changes the offset for where the pointer is now */
    update: (cursor: THREE.Vector2) => FrameOffset | undefined;
    hasChanged: boolean;
  };
};

const tempMatrix = new THREE.Matrix4();
const tempScale = new THREE.Vector3();
const tempVec = new THREE.Vector3();
const tempVecB = new THREE.Vector3();
const tempNdc = new THREE.Vector2();
const raycaster = new THREE.Raycaster();

/**
 * Arrows and rings on one coordinate frame that move and rotate it along and around its own axes.
 * They edit the frame's transform offset, the same value as the settings and the Transform Tree.
 * The handles keep their size on screen and are found by distance on screen, so a finger can miss
 * them by a bit.
 */
export class FrameHandles extends SceneExtension {
  public static extensionId = "foxglove.FrameHandles";

  #frameAxes: FrameAxes;
  #isActive = false;
  #onTap: ((cursor: THREE.Vector2) => void) | undefined;
  #frameId: string | undefined;
  #renderFrameId: AnyFrameId = CoordinateFrame.FALLBACK_FRAME_ID;
  #fixedFrameId: AnyFrameId = CoordinateFrame.FALLBACK_FRAME_ID;

  /** Origin and rotation of the frame in the render frame, and the size of a pixel there */
  #group = new THREE.Group();
  #metersPerPixel = 0;
  #handles: HandleMeshes[];
  #geometries: THREE.BufferGeometry[];

  #hovered: FrameHandle | undefined;
  #hoveredFrameId: string | undefined;
  #cursor = "";
  #press: Press | undefined;
  #pressListeners: AbortController | undefined;
  /** By signal: the canvas may be gone from its panel by the time this stops */
  #startListeners: AbortController | undefined;

  public constructor(renderer: Renderer, frameAxes: FrameAxes) {
    super(FrameHandles.extensionId, renderer);
    this.#frameAxes = frameAxes;

    const shaft = new THREE.CylinderGeometry(LINE_RADIUS, LINE_RADIUS, 1, 12);
    shaft.rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
    const head = new THREE.ConeGeometry(HEAD_RADIUS, HEAD_LENGTH, 24);
    head.rotateZ(-Math.PI / 2).translate(-HEAD_LENGTH / 2, 0, 0);
    const ring = new THREE.TorusGeometry(RING_RADIUS, LINE_RADIUS, 8, RING_POINTS);
    ring.rotateY(Math.PI / 2);
    this.#geometries = [shaft, head, ring];

    this.#handles = (["move", "rotate"] as const).flatMap((kind) =>
      AXES.map((axis): HandleMeshes => {
        const material = new THREE.MeshBasicMaterial({
          color: AXIS_COLORS[axis],
          transparent: true,
          opacity: REST_OPACITY,
          depthTest: false,
          depthWrite: false,
        });
        const group = new THREE.Group();
        group.quaternion.setFromUnitVectors(X_AXIS, UNIT_AXES[axis]);
        const createMesh = (geometry: THREE.BufferGeometry) => {
          const mesh = new THREE.Mesh(geometry, material);
          mesh.renderOrder = LATE_RENDER_ORDER;
          // Taps look through the handles for the frame below
          mesh.userData.picking = false;
          group.add(mesh);
          return mesh;
        };
        this.#group.add(group);
        return kind === "move"
          ? {
              handle: { kind, axis },
              material,
              group,
              shaft: createMesh(shaft),
              head: createMesh(head),
            }
          : (createMesh(ring), { handle: { kind, axis }, material, group });
      }),
    );
    this.#group.visible = false;
    this.add(this.#group);
  }

  public override dispose(): void {
    this.stop();
    for (const { material } of this.#handles) {
      material.dispose();
    }
    for (const geometry of this.#geometries) {
      geometry.dispose();
    }
    super.dispose();
  }

  /** Listens for presses. `onTap`: a handle was tapped, which is meant for what lies below it */
  public start(onTap: (cursor: THREE.Vector2) => void): void {
    this.#onTap = onTap;
    if (this.#isActive) {
      return;
    }
    this.#isActive = true;
    this.#frameAxes.isAdjusting = true;
    this.renderer.cameraHandler.holdView?.();
    this.renderer.input.on("mousemove", this.#handleMouseMove);
    // Before the camera controls and the input see a press on a handle
    const ownerWindow = this.renderer.ownerWindow;
    this.#startListeners = new ownerWindow.AbortController();
    this.renderer.gl.domElement.parentElement?.addEventListener(
      "pointerdown",
      this.#handlePointerDown,
      { capture: true, signal: this.#startListeners.signal },
    );
  }

  public stop(): void {
    if (!this.#isActive) {
      return;
    }
    this.#endPress();
    this.#isActive = false;
    this.#onTap = undefined;
    this.#frameAxes.isAdjusting = false;
    this.renderer.input.off("mousemove", this.#handleMouseMove);
    this.#startListeners?.abort();
    this.#startListeners = undefined;
    this.setFrame(undefined);
    this.setHoveredFrame(undefined);
  }

  /** Shows the handles on this frame */
  public setFrame(frameId: string | undefined): void {
    if (frameId !== this.#frameId) {
      this.#endPress();
      this.#frameId = frameId;
      this.#setHovered(undefined);
      this.#showHover();
    }
    this.renderer.queueAnimationFrame();
  }

  /** The frame below the cursor that a click would pick. A handle there comes first */
  public setHoveredFrame(frameId: string | undefined): void {
    this.#hoveredFrameId = frameId;
    this.#showHover();
  }

  #showHover(): void {
    const frameId =
      this.#press || this.#hovered || this.#hoveredFrameId === this.#frameId
        ? undefined
        : this.#hoveredFrameId;
    this.#frameAxes.setHoveredFrame(frameId);
    const cursor = this.#press
      ? "grabbing"
      : this.#hovered
        ? "grab"
        : frameId != undefined
          ? "pointer"
          : "";
    // Other tools set a cursor too, so leave it alone unless this one changes
    if (cursor !== this.#cursor) {
      this.#cursor = cursor;
      this.renderer.gl.domElement.style.cursor = cursor;
    }
  }

  /** True from pressing a handle to its release, so a still finger opens no menu */
  public isPressed(): boolean {
    return this.#press != undefined;
  }

  public override startFrame(
    currentTime: bigint,
    renderFrameId: AnyFrameId,
    fixedFrameId: AnyFrameId,
  ): void {
    super.startFrame(currentTime, renderFrameId, fixedFrameId);
    this.#renderFrameId = renderFrameId;
    this.#fixedFrameId = fixedFrameId;
    this.#group.visible = this.#place(currentTime);
    if (!this.#group.visible) {
      // Nothing would show what a drag changes
      this.#endPress();
    }
    this.#frameAxes.setAdjustedFrame(this.#group.visible ? this.#frameId : undefined);
  }

  /** Puts the handles on the frame. Returns false when there is nothing to drag */
  #place(currentTime: bigint): boolean {
    const { transformTree, input, cameraHandler } = this.renderer;
    const canvasSize = input.canvasSize;
    if (
      this.#frameId == undefined ||
      canvasSize.height === 0 ||
      // The offsets are off, so dragging would change nothing visible
      this.#frameAxes.isShowingOriginal() ||
      transformTree.frame(this.#frameId)?.parent() == undefined ||
      !frameTransform(
        tempMatrix,
        transformTree,
        this.#renderFrameId,
        this.#fixedFrameId,
        this.#frameId,
        currentTime,
      )
    ) {
      return false;
    }
    tempMatrix.decompose(this.#group.position, this.#group.quaternion, tempScale);

    const camera = cameraHandler.getActiveCamera();
    // The camera may have moved since the last draw
    camera.updateWorldMatrix(true, false);
    const pixels = pixelsPerMeter(camera, this.#group.position, canvasSize.height);
    if (pixels == undefined) {
      return false;
    }
    const shrink = Math.min(1, Math.min(canvasSize.width, canvasSize.height) / FULL_SIZE_CANVAS);
    this.#metersPerPixel = shrink / pixels;
    this.#group.scale.setScalar(this.#metersPerPixel);

    const view = this.#viewDirection(tempVec);
    const active = this.#press?.handle ?? this.#hovered;
    for (const { handle, material, group, shaft, head } of this.#handles) {
      const isActive = active?.kind === handle.kind && active.axis === handle.axis;
      material.color.copy(isActive ? ACTIVE_COLOR : AXIS_COLORS[handle.axis]);
      material.opacity = isActive ? 1 : this.#press ? ASIDE_OPACITY : REST_OPACITY;
      if (shaft && head) {
        group.visible =
          Math.abs(this.#axisDirection(tempVecB, handle.axis).dot(view)) < MAX_ARROW_FACING;
        shaft.scale.x = ARROW_END - HEAD_LENGTH;
        head.position.x = ARROW_END;
      }
    }
    return true;
  }

  /** From the camera to the handles */
  #viewDirection(out: THREE.Vector3): THREE.Vector3 {
    const camera = this.renderer.cameraHandler.getActiveCamera();
    return camera instanceof THREE.OrthographicCamera
      ? out.setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize()
      : out
          .setFromMatrixPosition(camera.matrixWorld)
          .sub(this.#group.position)
          .negate()
          .normalize();
  }

  #axisDirection(out: THREE.Vector3, axis: AxisIndex): THREE.Vector3 {
    return out.copy(UNIT_AXES[axis]).applyQuaternion(this.#group.quaternion);
  }

  /** A position in the render frame on the canvas in CSS pixels, or undefined behind the camera */
  #toScreen(position: THREE.Vector3): ScreenPoint | undefined {
    const camera = this.renderer.cameraHandler.getActiveCamera();
    const { width, height } = this.renderer.input.canvasSize;
    const { x, y, z } = tempVec.copy(position).project(camera);
    return Math.abs(z) > 1 ? undefined : { x: ((x + 1) * width) / 2, y: ((1 - y) * height) / 2 };
  }

  /** The handle's line on screen; parts behind the camera are left out */
  #outline({ kind, axis }: FrameHandle): (ScreenPoint | undefined)[] {
    const position = new THREE.Vector3();
    const count = kind === "move" ? ARROW_POINTS : RING_POINTS;
    return Array.from({ length: count + 1 }, (_unused, i) => {
      const part = i / count;
      if (kind === "move") {
        position
          .copy(UNIT_AXES[axis])
          .multiplyScalar(ARROW_START + part * (ARROW_END - ARROW_START));
      } else {
        const angle = part * 2 * Math.PI;
        position.set(0, 0, 0);
        position.setComponent((axis + 1) % 3, Math.cos(angle) * RING_RADIUS);
        position.setComponent((axis + 2) % 3, Math.sin(angle) * RING_RADIUS);
      }
      position
        .multiplyScalar(this.#metersPerPixel)
        .applyQuaternion(this.#group.quaternion)
        .add(this.#group.position);
      return this.#toScreen(position);
    });
  }

  #handleAt(cursor: THREE.Vector2, radius: number): FrameHandle | undefined {
    if (!this.#group.visible) {
      return undefined;
    }
    let closest: FrameHandle | undefined;
    let closestDistance = radius;
    for (const { handle, group } of this.#handles) {
      const distance = group.visible ? distanceToPolyline(cursor, this.#outline(handle)) : Infinity;
      if (distance < closestDistance) {
        closest = handle;
        closestDistance = distance;
      }
    }
    return closest;
  }

  #setHovered(handle: FrameHandle | undefined): void {
    if (handle?.kind === this.#hovered?.kind && handle?.axis === this.#hovered?.axis) {
      return;
    }
    this.#hovered = handle;
    this.#showHover();
    this.renderer.queueAnimationFrame();
  }

  #handleMouseMove = (
    cursor: THREE.Vector2,
    _world: THREE.Vector3 | undefined,
    event: MouseEvent,
  ): void => {
    const isTouch = "pointerType" in event && event.pointerType === "touch";
    if (!this.#press && !isTouch) {
      // With a button down the camera is moving
      this.#setHovered(event.buttons === 0 ? this.#handleAt(cursor, GRAB_RADIUS) : undefined);
    }
  };

  #canvasPoint(event: PointerEvent): THREE.Vector2 {
    const rect = this.renderer.gl.domElement.getBoundingClientRect();
    return new THREE.Vector2(event.clientX - rect.left, event.clientY - rect.top);
  }

  #rayAt(cursor: THREE.Vector2, camera: THREE.Camera): THREE.Ray {
    const { width, height } = this.renderer.input.canvasSize;
    raycaster.setFromCamera(
      tempNdc.set((cursor.x / width) * 2 - 1, 1 - (cursor.y / height) * 2),
      camera,
    );
    return raycaster.ray.clone();
  }

  #handlePointerDown = (event: PointerEvent): void => {
    const canvas = this.renderer.gl.domElement;
    if (event.target !== canvas) {
      return;
    }
    if (this.#press) {
      // Another finger makes it a pinch, which was not meant to move the frame
      event.stopPropagation();
      this.#cancelPress();
      return;
    }
    // A second finger beside one on the scene makes a pinch
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const isTouch = event.pointerType !== "mouse";
    const start = this.#canvasPoint(event);
    const handle = this.#handleAt(start, isTouch ? TOUCH_GRAB_RADIUS : GRAB_RADIUS);
    if (!handle || this.#frameId == undefined) {
      return;
    }
    // Keeps the camera still while a handle is dragged
    event.stopPropagation();
    this.#press = { pointerId: event.pointerId, isTouch, handle, frameId: this.#frameId, start };
    this.#frameAxes.isDragging = true;
    this.#showHover();

    // The canvas's own window: a popout has another, which takes only its own signals
    const ownerWindow = this.renderer.ownerWindow;
    const listeners = new ownerWindow.AbortController();
    this.#pressListeners = listeners;
    const { signal } = listeners;
    ownerWindow.addEventListener("pointermove", this.#handlePressMove, { signal });
    ownerWindow.addEventListener("pointerup", this.#handlePressUp, { signal });
    ownerWindow.addEventListener("pointercancel", this.#handlePressUp, { signal });
    ownerWindow.addEventListener(
      "keydown",
      (keyEvent) => {
        if (isThreeDeeShortcut("3d.finishMeasurement", keyEvent)) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          this.#cancelPress();
        }
      },
      { signal, capture: true },
    );
    this.renderer.queueAnimationFrame();
  };

  #handlePressMove = (event: PointerEvent): void => {
    const press = this.#press;
    if (!press || event.pointerId !== press.pointerId) {
      return;
    }
    if (event.buttons === 0) {
      // The release was missed, for example while another window had the focus
      this.#endPress();
      return;
    }
    const cursor = this.#canvasPoint(event);
    if (!press.drag) {
      if (cursor.distanceTo(press.start) < (press.isTouch ? TOUCH_DRAG_START : DRAG_START)) {
        return;
      }
      // From here on, so the frame doesn't jump by the distance the press took to become a drag
      const update = this.#startDrag(press, cursor);
      if (!update) {
        this.#endPress();
        return;
      }
      press.drag = { update, hasChanged: false };
      return;
    }
    const offset = press.drag.update(cursor);
    if (offset) {
      this.#frameAxes.adjustFrame(press.frameId, offset, {
        isNewStep: !press.drag.hasChanged,
        isDragging: true,
      });
      press.drag.hasChanged = true;
    }
  };

  /**
   * Everything is measured in the render frame and with the camera as they were when the drag
   * began. The view may follow the dragged frame, and then the scene or the camera moves with every
   * change, which would change the next measurement.
   */
  #startDrag(
    { handle, frameId }: Press,
    cursor: THREE.Vector2,
  ): NonNullable<Press["drag"]>["update"] | undefined {
    const adjustment = this.#frameAxes.adjustment(frameId);
    if (!adjustment?.result) {
      return undefined;
    }
    const { axis, kind } = handle;
    const offset: FrameOffset = adjustment.offset ?? { xyz: [0, 0, 0], rpy: [0, 0, 0] };
    const origin = this.#group.position.clone();
    const direction = this.#axisDirection(new THREE.Vector3(), axis);
    const camera = this.renderer.cameraHandler.getActiveCamera().clone();

    if (kind === "move") {
      const rotation: Quat = adjustment.result.rotation;
      const start = distanceAlongAxis(this.#rayAt(cursor, camera), origin, direction);
      if (start == undefined) {
        return undefined;
      }
      // Millimeters, or finer when a pixel is less than that
      const step = Math.min(MAX_STEP_METERS, 10 ** Math.floor(Math.log10(this.#metersPerPixel)));
      return (now) => {
        const distance = distanceAlongAxis(this.#rayAt(now, camera), origin, direction);
        return distance == undefined
          ? undefined
          : movedOffset(offset, rotation, axis, roundTo(distance - start, step));
      };
    }

    const drag = new RingDrag({
      origin,
      axis: direction,
      view: this.#viewDirection(new THREE.Vector3()),
      ray: this.#rayAt(cursor, camera),
      cursor,
      radius: RING_RADIUS * this.#metersPerPixel,
      toScreen: (position) => this.#toScreen(position),
    });
    return (now) => {
      const degrees = drag.update(this.#rayAt(now, camera), now);
      return degrees == undefined
        ? undefined
        : rotatedOffset(offset, axis, roundTo(degrees, STEP_DEGREES));
    };
  }

  #handlePressUp = (event: PointerEvent): void => {
    const press = this.#press;
    if (!press || event.pointerId !== press.pointerId) {
      return;
    }
    this.#endPress();
    if (!press.drag && event.type === "pointerup") {
      this.#onTap?.(press.start);
    }
  };

  /** Ends the press and puts the frame back */
  #cancelPress(): void {
    const hasChanged = this.#press?.drag?.hasChanged === true;
    this.#endPress();
    if (hasChanged) {
      this.#frameAxes.undoAdjustment();
    }
  }

  #endPress(): void {
    this.#pressListeners?.abort();
    this.#pressListeners = undefined;
    if (this.#press) {
      this.#press = undefined;
      this.#frameAxes.isDragging = false;
      this.#hovered = undefined;
      this.#showHover();
      this.renderer.queueAnimationFrame();
    }
  }
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}
