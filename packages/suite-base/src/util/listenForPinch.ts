// SPDX-License-Identifier: MPL-2.0

export type PinchEvent = {
  /** Midpoint between the two fingers, in client coordinates */
  center: { x: number; y: number };
  /** Movement of the midpoint since the previous event */
  deltaX: number;
  deltaY: number;
  /** Finger distance over the distance at the previous event: above 1 when the fingers spread */
  scale: number;
  /**
   * Radians the fingers turned around each other since the previous event, clockwise on screen.
   * Stays 0 until they clearly twist, so a pinch or a two-finger drag doesn't turn the view.
   */
  rotation: number;
};

/** Finger travel around the midpoint, in CSS pixels, from which two fingers count as twisting */
const TWIST_THRESHOLD_PX = 25;

/** The angle in (-π, π] */
function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

/**
 * Calls `onPinch` while two touches move on `element`, with the change since the previous call, so
 * a handler can zoom around `center` by `scale` and pan by the delta in one step. Mouse and pen
 * pointers are ignored. Returns a function that removes the listeners.
 */
export function listenForPinch(
  element: HTMLElement,
  onPinch: (event: PinchEvent) => void,
): () => void {
  const touches = new Map<number, { x: number; y: number }>();
  let last: { center: { x: number; y: number }; distance: number; angle: number } | undefined;
  /** Turned since the second finger touched down */
  let twist = 0;
  let isTwisting = false;

  const measure = () => {
    const [a, b] = [...touches.values()];
    if (!a || !b || touches.size !== 2) {
      return undefined;
    }
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  };

  const restart = () => {
    last = measure();
    twist = 0;
    isTwisting = false;
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") {
      return;
    }
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    restart();
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!touches.has(event.pointerId)) {
      return;
    }
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const next = measure();
    if (next && last && last.distance > 0 && next.distance > 0) {
      const turned = wrapAngle(next.angle - last.angle);
      const rotation = isTwisting ? turned : 0;
      twist += turned;
      isTwisting ||= (Math.abs(twist) * next.distance) / 2 > TWIST_THRESHOLD_PX;
      onPinch({
        center: next.center,
        deltaX: next.center.x - last.center.x,
        deltaY: next.center.y - last.center.y,
        scale: next.distance / last.distance,
        rotation,
      });
    }
    last = next;
  };
  const onPointerUp = (event: PointerEvent) => {
    touches.delete(event.pointerId);
    restart();
  };

  // The page must not pinch-zoom or scroll while the fingers are on the element
  const previousTouchAction = element.style.touchAction;
  element.style.touchAction = "none";
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("pointermove", onPointerMove);
  element.addEventListener("pointerup", onPointerUp);
  element.addEventListener("pointercancel", onPointerUp);
  return () => {
    element.style.touchAction = previousTouchAction;
    element.removeEventListener("pointerdown", onPointerDown);
    element.removeEventListener("pointermove", onPointerMove);
    element.removeEventListener("pointerup", onPointerUp);
    element.removeEventListener("pointercancel", onPointerUp);
  };
}
