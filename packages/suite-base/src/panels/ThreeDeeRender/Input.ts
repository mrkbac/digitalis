// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import EventEmitter from "eventemitter3";
import * as THREE from "three";

import { listenForPinch } from "@digitalis/suite-base/util/listenForPinch";

const MAX_DIST = 1;
/** A finger wobbles more than a mouse, so a tap may move this far and still count as a click */
const TOUCH_MAX_DIST = 10;

/** A touch released within this long and this far from where it went down is a tap */
const TAP_MS = 300;
const TAP_PX = 10;
/** Two taps this close in time and space are a double tap */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

const tempVec2 = new THREE.Vector2();

const XY_PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

export type InputEvents = {
  resize: (windowSize: THREE.Vector2) => void;
  click: (
    cursorCoords: THREE.Vector2,
    worldSpaceCursorCoords: THREE.Vector3 | undefined,
    event: MouseEvent,
  ) => void;
  mousedown: (
    cursorCoords: THREE.Vector2,
    worldSpaceCursorCoords: THREE.Vector3 | undefined,
    event: MouseEvent,
  ) => void;
  mousemove: (
    cursorCoords: THREE.Vector2,
    worldSpaceCursorCoords: THREE.Vector3 | undefined,
    event: MouseEvent,
  ) => void;
  /** The mouse left the canvas, or something above it took it */
  mouseleave: () => void;
  mouseup: (
    cursorCoords: THREE.Vector2,
    worldSpaceCursorCoords: THREE.Vector3 | undefined,
    event: MouseEvent,
  ) => void;
  wheel: (
    cursorCoords: THREE.Vector2,
    worldSpaceCursorCoords: THREE.Vector3 | undefined,
    event: WheelEvent,
  ) => void;
  /** Two-finger touch gesture; see `PinchEvent` */
  pinch: (
    centerCoords: THREE.Vector2,
    scale: number,
    delta: THREE.Vector2,
    rotation: number,
  ) => void;
  /** With a listener, the second tap of a double tap emits no click */
  doubletap: (cursorCoords: THREE.Vector2) => void;
  keydown: (key: KeyboardEvent["key"], event: KeyboardEvent) => void;
};

export class Input extends EventEmitter<InputEvents> {
  readonly #canvas: HTMLCanvasElement;
  /** Size in CSS pixels */
  public canvasSize: THREE.Vector2;
  readonly #resizeObserver: ResizeObserver;
  #startClientPos?: THREE.Vector2;
  /** Pointers currently down; a gesture with more than one (a pinch) is never a click */
  #pointersDown = new Set<number>();
  /** Pointer followed by the drag started with `trackDrag()`, and how to stop it */
  #dragPointerId?: number;
  #stopDrag?: () => void;
  #touchDown?: { x: number; y: number; time: number };
  #lastTap?: { x: number; y: number; time: number };
  readonly #removePinchListeners: () => void;
  #cursorCoords = new THREE.Vector2();
  #worldSpaceCursorCoords?: THREE.Vector3;
  #raycaster = new THREE.Raycaster();

  public constructor(
    canvas: HTMLCanvasElement,
    private getCamera: () => THREE.Camera,
  ) {
    super();

    const parentEl = canvas.parentElement;
    if (!parentEl) {
      throw new Error("<canvas> must be parented to a DOM element");
    }

    this.#canvas = canvas;
    this.canvasSize = new THREE.Vector2();
    this.#onResize([]);

    // Resize synchronously, so the canvas is redrawn at its new size in the same frame the panel
    // resizes (a debounce paints one frame of the old canvas in the new box while dragging a split).
    // The canvas is absolutely positioned, so resizing it can't resize the observed parent.
    const Observer = canvas.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    this.#resizeObserver = new Observer(this.#onResize);
    this.#resizeObserver.observe(parentEl);

    canvas.addEventListener("pointerdown", this.#onMouseDown);
    canvas.addEventListener("pointermove", this.#onMouseMove);
    canvas.addEventListener("pointerleave", this.#onMouseLeave);
    canvas.addEventListener("pointerup", this.#onMouseUp);
    canvas.addEventListener("pointercancel", this.#onPointerCancel);
    canvas.addEventListener("click", this.#onClick);
    canvas.addEventListener("wheel", this.#onWheel);
    canvas.addEventListener("touchstart", this.#onTouchStart, { passive: false });
    canvas.addEventListener("touchend", this.#onTouchEnd, { passive: false });
    canvas.addEventListener("touchmove", this.#onTouchMove, { passive: false });
    canvas.addEventListener("touchcancel", this.#onTouchCancel, { passive: false });
    this.#removePinchListeners = listenForPinch(
      canvas,
      ({ center, deltaX, deltaY, scale, rotation }) => {
        const rect = canvas.getBoundingClientRect();
        this.emit(
          "pinch",
          new THREE.Vector2(center.x - rect.left, center.y - rect.top),
          scale,
          new THREE.Vector2(deltaX, deltaY),
          rotation,
        );
      },
    );
  }

  public dispose(): void {
    const canvas = this.#canvas;

    this.removeAllListeners();
    this.#resizeObserver.disconnect();

    canvas.removeEventListener("pointerdown", this.#onMouseDown);
    canvas.removeEventListener("pointermove", this.#onMouseMove);
    canvas.removeEventListener("pointerleave", this.#onMouseLeave);
    canvas.removeEventListener("pointerup", this.#onMouseUp);
    canvas.removeEventListener("pointercancel", this.#onPointerCancel);
    canvas.removeEventListener("click", this.#onClick);
    canvas.removeEventListener("wheel", this.#onWheel);
    canvas.removeEventListener("touchstart", this.#onTouchStart);
    canvas.removeEventListener("touchend", this.#onTouchEnd);
    canvas.removeEventListener("touchmove", this.#onTouchMove);
    canvas.removeEventListener("touchcancel", this.#onTouchCancel);
    this.#removePinchListeners();
    this.#stopDrag?.();
  }

  /**
   * Call this from mousedown to activate event tracking for a drag. Pointer moves are handled on
   * the window and `onUpdate()` is called until the pointer is released or the drag is canceled.
   * A second finger touching down ends the drag, so a pinch takes over.
   */
  public trackDrag(onUpdate: (cursorCoords: THREE.Vector2) => void): void {
    this.#stopDrag?.();
    const pointerId = this.#dragPointerId;
    const listener = (event: PointerEvent) => {
      if (pointerId != undefined && event.pointerId !== pointerId) {
        return;
      }
      event.preventDefault();
      this.#updateCursorCoords(event);
      onUpdate(this.#cursorCoords);
    };
    const ownerWindow = this.#canvas.ownerDocument.defaultView ?? window;
    const stop = () => {
      ownerWindow.removeEventListener("pointermove", listener);
      ownerWindow.removeEventListener("pointerup", stop);
      ownerWindow.removeEventListener("pointercancel", stop);
      if (this.#stopDrag === stop) {
        this.#stopDrag = undefined;
      }
    };
    this.#stopDrag = stop;
    ownerWindow.addEventListener("pointermove", listener);
    ownerWindow.addEventListener("pointerup", stop);
    ownerWindow.addEventListener("pointercancel", stop);
  }

  #onResize = (_entries: ResizeObserverEntry[]): void => {
    if (this.#canvas.parentElement) {
      const newSize = innerSize(this.#canvas.parentElement);
      if (isNaN(newSize.width) || isNaN(newSize.height)) {
        return;
      }
      if (newSize.width !== this.canvasSize.width || newSize.height !== this.canvasSize.height) {
        this.canvasSize.width = newSize.width;
        this.canvasSize.height = newSize.height;
        this.emit("resize", this.canvasSize);
      }
    }
  };

  #onMouseDown = (event: PointerEvent): void => {
    // A primary pointer starts a new gesture, so pointers released outside the canvas (whose
    // pointerup never reached it) can't make later taps look like pinches
    if (event.isPrimary) {
      this.#pointersDown.clear();
    }
    this.#pointersDown.add(event.pointerId);
    this.#startClientPos =
      this.#pointersDown.size === 1 ? new THREE.Vector2(event.offsetX, event.offsetY) : undefined;
    // Another finger joining a touch is a pinch, not a new press
    if (event.pointerType === "touch" && !event.isPrimary) {
      this.#stopDrag?.();
      this.#touchDown = undefined;
      return;
    }
    this.#dragPointerId = event.pointerId;
    this.#touchDown =
      event.pointerType === "touch"
        ? { x: event.clientX, y: event.clientY, time: event.timeStamp }
        : undefined;
    this.#updateCursorCoords(event);
    this.emit("mousedown", this.#cursorCoords, this.#worldSpaceCursorCoords, event);
  };

  #onMouseMove = (event: PointerEvent): void => {
    if (event.pointerType === "touch" && !event.isPrimary) {
      return;
    }
    this.#updateCursorCoords(event);
    this.emit("mousemove", this.#cursorCoords, this.#worldSpaceCursorCoords, event);
  };

  #onMouseLeave = (): void => {
    this.emit("mouseleave");
  };

  #onMouseUp = (event: PointerEvent): void => {
    this.#pointersDown.delete(event.pointerId);
    if (event.pointerType === "touch" && !event.isPrimary) {
      return;
    }
    this.#updateCursorCoords(event);
    this.emit("mouseup", this.#cursorCoords, this.#worldSpaceCursorCoords, event);
    if (this.#isDoubleTap(event) && this.listenerCount("doubletap") > 0) {
      // The double tap replaces the second tap's click, so it doesn't pick twice
      this.#startClientPos = undefined;
      this.emit("doubletap", this.#cursorCoords);
    }
    // The touch handlers cancel the browser's own click (they keep the page from scrolling), so a
    // tap becomes a click here
    if (event.pointerType !== "mouse") {
      this.#emitClick(event, TOUCH_MAX_DIST);
    }
  };

  #isDoubleTap(event: PointerEvent): boolean {
    const down = this.#touchDown;
    this.#touchDown = undefined;
    if (
      !down ||
      event.timeStamp - down.time > TAP_MS ||
      Math.hypot(event.clientX - down.x, event.clientY - down.y) > TAP_PX
    ) {
      return false;
    }
    const tap = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    const last = this.#lastTap;
    if (
      last &&
      tap.time - last.time <= DOUBLE_TAP_MS &&
      Math.hypot(tap.x - last.x, tap.y - last.y) <= DOUBLE_TAP_PX
    ) {
      this.#lastTap = undefined;
      return true;
    }
    this.#lastTap = tap;
    return false;
  }

  #onPointerCancel = (event: PointerEvent): void => {
    this.#pointersDown.delete(event.pointerId);
    this.#startClientPos = undefined;
  };

  #onClick = (event: MouseEvent): void => {
    this.#emitClick(event, MAX_DIST);
  };

  #emitClick(event: MouseEvent, maxDist: number): void {
    if (!this.#startClientPos) {
      return;
    }

    const dist = this.#startClientPos.distanceTo(tempVec2.set(event.offsetX, event.offsetY));
    this.#startClientPos = undefined;

    if (dist > maxDist) {
      return;
    }

    this.#updateCursorCoords(event);
    this.emit("click", this.#cursorCoords, this.#worldSpaceCursorCoords, event);
  }

  #onWheel = (event: WheelEvent): void => {
    this.#updateCursorCoords(event);
    this.emit("wheel", this.#cursorCoords, this.#worldSpaceCursorCoords, event);
  };

  #onTouchStart = (event: TouchEvent): void => {
    event.preventDefault();
  };

  #onTouchEnd = (event: TouchEvent): void => {
    event.preventDefault();
  };

  #onTouchMove = (event: TouchEvent): void => {
    event.preventDefault();
  };

  #onTouchCancel = (event: TouchEvent): void => {
    event.preventDefault();
  };

  #updateCursorCoords(event: MouseEvent): void {
    const canvasRect = this.#canvas.getBoundingClientRect();
    const offsetX = event.clientX - canvasRect.left;
    const offsetY = event.clientY - canvasRect.top;

    this.#cursorCoords.x = offsetX;
    this.#cursorCoords.y = offsetY;

    this.#raycaster.setFromCamera(
      // Cursor position in NDC
      tempVec2.set(
        (offsetX / this.canvasSize.width) * 2 - 1,
        -((offsetY / this.canvasSize.height) * 2 - 1),
      ),
      this.getCamera(),
    );
    this.#worldSpaceCursorCoords =
      this.#raycaster.ray.intersectPlane(
        XY_PLANE,
        this.#worldSpaceCursorCoords ?? new THREE.Vector3(),
      ) ?? undefined;
  }
}

function innerSize(node: HTMLElement) {
  const cs = (node.ownerDocument.defaultView ?? window).getComputedStyle(node);

  const paddingX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const paddingY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);

  const borderX = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  const borderY = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);

  const width = node.clientWidth - paddingX - borderX;
  const height = node.clientHeight - paddingY - borderY;

  return { width, height };
}
