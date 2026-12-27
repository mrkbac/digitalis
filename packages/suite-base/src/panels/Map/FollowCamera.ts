// SPDX-License-Identifier: MPL-2.0

import { LngLat } from "maplibre-gl";
import type { Map as MapLibreMap, MapLibreEvent, MapTouchEvent } from "maplibre-gl";

import { FOLLOW_MOVE_EVENT, isFollowMove } from "./config";

/** Where following puts the camera; bearing and pitch stay as they are when undefined. */
export type FollowTarget = {
  center: [number, number];
  bearing?: number;
  pitch?: number;
};

export type FollowListener = { onPause: () => void; onResume: () => void };

/** After a pinch, one finger left on the map pans once it has moved this far, not as it lifts. */
const PAN_AFTER_PINCH_PX = 10;
/** How long the way back takes when following resumes. */
const RESUME_MS = 400;
/** Glide of smooth following, about the time between two positions. */
const GLIDE_MS = 200;

/** Whether two angles are the same direction */
function isSameAngle(a: number, b: number): boolean {
  return Math.abs(Math.sin(((a - b) * Math.PI) / 360)) < 1e-9;
}

/**
 * Keeps the camera on a moving target until the user moves the map away. Zooming and tilting keep
 * following, around the target. Panning pauses it until `resume`, and so does rotating by hand
 * while the target sets the bearing.
 */
export class FollowCamera {
  readonly #map: MapLibreMap;
  readonly #listener: FollowListener;
  readonly #abort = new AbortController();
  #target: FollowTarget | undefined;
  #isSmooth = false;
  #isPaused = false;
  /** A mouse button or finger is on the map: it must not move away underneath. */
  #isPressed = false;
  /** The user is moving the camera, including the inertia afterwards. */
  #isUserMoving = false;
  /** The camera is gliding to the target. */
  #isGliding = false;
  #resumeUntil = 0;
  /** Where the current gesture alone would have put the center. */
  #proposed: LngLat | undefined;
  /** From there to the center shown when a gesture let go of the target partway through. */
  #drift: { lng: number; lat: number } | undefined;
  /** Set from the second finger's touch until the next single one. */
  #isPinch = false;
  /** Where the finger left over from a pinch was first seen. */
  #leftoverFinger: { x: number; y: number } | undefined;

  public constructor(map: MapLibreMap, listener: FollowListener) {
    this.#map = map;
    this.#listener = listener;

    map.setTransformCameraUpdate(({ center }) => this.#adjust(center));
    map.on("movestart", this.#onMoveStart);
    map.on("move", this.#onMove);
    map.on("moveend", this.#onMoveEnd);
    map.on("touchstart", this.#onTouchStart);
    map.on("drag", this.#onDrag);
    map.on("rotatestart", this.#onRotateStart);
    map.on("boxzoomend", this.#pauseByHand);

    const { signal } = this.#abort;
    const element = map.getCanvasContainer();
    const view = element.ownerDocument.defaultView;
    element.addEventListener(
      "pointerdown",
      () => {
        this.#isPressed = true;
      },
      { signal },
    );
    for (const type of ["pointerup", "pointercancel", "blur"]) {
      view?.addEventListener(type, this.#onRelease, { signal, capture: true });
    }
  }

  public dispose(): void {
    this.#abort.abort();
    this.#map.setTransformCameraUpdate(null);
    this.#map.off("movestart", this.#onMoveStart);
    this.#map.off("move", this.#onMove);
    this.#map.off("moveend", this.#onMoveEnd);
    this.#map.off("touchstart", this.#onTouchStart);
    this.#map.off("drag", this.#onDrag);
    this.#map.off("rotatestart", this.#onRotateStart);
    this.#map.off("boxzoomend", this.#pauseByHand);
  }

  /** Follows `target` from now on, or nothing when undefined. A pause stays. */
  public setTarget(target: FollowTarget | undefined, options: { isSmooth: boolean }): void {
    this.#target = target;
    this.#isSmooth = options.isSmooth;
    this.#update();
  }

  /**
   * Leaves the camera to a move that shows something else until `resume`, also when the target
   * isn't known yet.
   */
  public pause(): void {
    if (this.#isPaused) {
      return;
    }
    this.#isPaused = true;
    this.#listener.onPause();
  }

  #pauseByHand = (): void => {
    if (this.#target) {
      this.pause();
    }
  };

  /** Pauses within a gesture that already moved the center unseen, so the map doesn't jump there. */
  #pauseInPlace(): void {
    if (this.#proposed && this.#target && !this.#isPaused) {
      const [lng, lat] = this.#target.center;
      this.#drift = { lng: lng - this.#proposed.lng, lat: lat - this.#proposed.lat };
    }
    this.#pauseByHand();
  }

  public resume = (): void => {
    if (!this.#isPaused) {
      return;
    }
    // Ends the inertia of the pan that paused following
    this.#map.stop();
    this.#isPaused = false;
    this.#isUserMoving = false;
    this.#drift = undefined;
    this.#resumeUntil = performance.now() + RESUME_MS;
    this.#listener.onResume();
    this.#update();
  };

  #update(): void {
    const target = this.#target;
    if (!target || this.#isPaused || this.#isPressed || this.#isUserMoving) {
      return;
    }
    const map = this.#map;
    const center = map.getCenter();
    if (
      !this.#isGliding &&
      Math.abs(center.lng - target.center[0]) < 1e-9 &&
      Math.abs(center.lat - target.center[1]) < 1e-9 &&
      (target.bearing == undefined || isSameAngle(target.bearing, map.getBearing())) &&
      (target.pitch == undefined || target.pitch === map.getPitch())
    ) {
      return;
    }
    // Gliding redraws the map on every display frame; jumping only when a new position arrives.
    // Seeks and big moves always jump.
    const resumeMs = this.#resumeUntil - performance.now();
    const duration = resumeMs > 0 ? resumeMs : this.#isSmooth ? GLIDE_MS : 0;
    if (duration > 0 && map.getBounds().contains(target.center)) {
      map.easeTo(
        {
          ...target,
          duration,
          ...(resumeMs > 0 ? {} : { easing: (t: number) => t, essential: true }),
        },
        FOLLOW_MOVE_EVENT,
      );
    } else {
      map.jumpTo(target, FOLLOW_MOVE_EVENT);
    }
  }

  /** Holds the target in place while anything else, such as zooming, moves the camera. */
  #adjust(proposed: LngLat): { center?: LngLat; bearing?: number } {
    this.#proposed = proposed;
    if (this.#drift) {
      return {
        center: new LngLat(proposed.lng + this.#drift.lng, proposed.lat + this.#drift.lat),
      };
    }
    if (!this.#target || this.#isPaused || this.#isGliding) {
      return {};
    }
    const { bearing } = this.#target;
    const center = new LngLat(...this.#target.center);
    return bearing == undefined ? { center } : { center, bearing };
  }

  #onMoveStart = (event: MapLibreEvent): void => {
    this.#isGliding = isFollowMove(event);
    this.#isUserMoving = event.originalEvent != undefined;
  };

  #onMove = ({ originalEvent }: MapLibreEvent): void => {
    // Arrow keys pan; with Shift they rotate and tilt
    const key = originalEvent as Partial<KeyboardEvent> | undefined;
    if (key?.key?.startsWith("Arrow") === true && key.shiftKey !== true) {
      this.#pauseByHand();
    }
  };

  #onMoveEnd = (): void => {
    const wasFollowMove = this.#isGliding;
    this.#isGliding = false;
    this.#isUserMoving = false;
    this.#drift = undefined;
    if (!wasFollowMove) {
      this.#update();
    }
  };

  #onTouchStart = ({ originalEvent }: MapTouchEvent): void => {
    this.#isPinch = originalEvent.touches.length > 1;
    this.#leftoverFinger = undefined;
  };

  #onDrag = ({ originalEvent }: MapLibreEvent): void => {
    // No `instanceof`: the panel may be in a window of its own
    const touches = (originalEvent as Partial<TouchEvent> | undefined)?.touches;
    if (!touches || !this.#isPinch) {
      this.#pauseByHand();
      return;
    }
    // Two fingers zoom around the target. The one left afterwards may pan, but not by lifting it.
    const finger = touches[0];
    if (touches.length !== 1 || !finger) {
      return;
    }
    const start = (this.#leftoverFinger ??= { x: finger.clientX, y: finger.clientY });
    if (Math.hypot(finger.clientX - start.x, finger.clientY - start.y) >= PAN_AFTER_PINCH_PX) {
      this.#pauseInPlace();
    }
  };

  #onRotateStart = ({ originalEvent }: MapLibreEvent): void => {
    if (originalEvent != undefined && this.#target?.bearing != undefined) {
      this.#pauseInPlace();
    }
  };

  #onRelease = (): void => {
    this.#isPressed = false;
    this.#update();
  };
}
