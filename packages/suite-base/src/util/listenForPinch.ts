// SPDX-License-Identifier: MPL-2.0

export type PinchEvent = {
  /** Midpoint between the two fingers, in client coordinates */
  center: { x: number; y: number };
  /** Movement of the midpoint since the previous event */
  deltaX: number;
  deltaY: number;
  /** Finger distance over the distance at the previous event: above 1 when the fingers spread */
  scale: number;
};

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
  let last: { center: { x: number; y: number }; distance: number } | undefined;

  const measure = () => {
    const [a, b] = [...touches.values()];
    if (!a || !b || touches.size !== 2) {
      return undefined;
    }
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") {
      return;
    }
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    last = measure();
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!touches.has(event.pointerId)) {
      return;
    }
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const next = measure();
    if (next && last && last.distance > 0 && next.distance > 0) {
      onPinch({
        center: next.center,
        deltaX: next.center.x - last.center.x,
        deltaY: next.center.y - last.center.y,
        scale: next.distance / last.distance,
      });
    }
    last = next;
  };
  const onPointerUp = (event: PointerEvent) => {
    touches.delete(event.pointerId);
    last = measure();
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
