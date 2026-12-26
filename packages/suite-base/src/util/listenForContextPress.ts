// SPDX-License-Identifier: MPL-2.0

/** Where a menu was asked for. */
export type ContextPress = {
  clientX: number;
  clientY: number;
  /** The element under the pointer. */
  target: Element | undefined;
};

/** How long one finger has to stay still, close to what phones use themselves */
const LONG_PRESS_MS = 500;
/** A timer this late means the page was busy, so the finger may have lifted without us knowing yet */
const BUSY_MS = 50;
/** How long the press then waits for the finger's release to arrive */
const RELEASE_WAIT_MS = 100;
/** A finger wobbles more than a mouse */
const TOUCH_MOVE_PX = 10;
const MOUSE_MOVE_PX = 3;

/** Text fields keep the browser's menu, to paste. Other controls only keep their long press. */
const TEXT_FIELD_SELECTOR = "input, textarea, select, [contenteditable='true']";
/** A button that is most of what there is to press in a row can opt in with `data-context-press`. */
const CONTROL_SELECTOR = `${TEXT_FIELD_SELECTOR}, button:not([data-context-press]), a[href], [role='slider'], [draggable='true']`;

/** Elements of a popout belong to another window, whose `Element` is a different class. */
function asElement(target: EventTarget | null): Element | undefined {
  return target != undefined && "closest" in target ? (target as Element) : undefined;
}

/**
 * Calls `onPress` when a menu is asked for on `element`: by a right-click released without
 * dragging, as right-drag pans or rotates some panels, or by a long press of one still finger.
 * `onPress` returns whether it opened a menu. Returns a function that removes the listeners.
 *
 * iOS sends web pages no event for a long press and panels cancel touches to keep the page from
 * scrolling, so the long press is timed here. When it fires, the gesture that began with the touch
 * is canceled: releasing the finger neither clicks nor pans what is under the menu.
 */
export function listenForContextPress(
  element: HTMLElement,
  onPress: (press: ContextPress) => boolean,
): () => void {
  // A popout has its own window; the main one pauses its timers and frames while covered
  const ownerWindow = element.ownerDocument.defaultView ?? window;
  const controller = new ownerWindow.AbortController();
  const capture = { capture: true, signal: controller.signal };

  let lastPointerType = "mouse";
  let rightDown: { x: number; y: number } | undefined;
  let touch:
    | {
        id: number;
        x: number;
        y: number;
        timer: number;
        /** What is under the finger */
        target: Element | undefined;
        /** What got the events, which end there too */
        receiver: EventTarget | null;
      }
    | undefined;
  /** The finger whose long press opened a menu; its events are kept from the panel until it lifts */
  let openedBy: number | undefined;
  /** The browser may click or ask for its own menu when that finger lifts */
  let swallowClick = false;

  const cancelTouch = () => {
    ownerWindow.clearTimeout(touch?.timer);
    touch = undefined;
  };

  const openFromTouch = ({ id: pointerId, x, y, target, receiver }: NonNullable<typeof touch>) => {
    cancelTouch();
    if (!onPress({ clientX: x, clientY: y, target })) {
      return;
    }
    receiver?.dispatchEvent(
      new ownerWindow.PointerEvent("pointercancel", {
        bubbles: true,
        pointerId,
        pointerType: "touch",
        isPrimary: true,
        clientX: x,
        clientY: y,
      }),
    );
    openedBy = pointerId;
    swallowClick = true;
  };

  /** Opens the menu if the finger is still down and still after `ms`; returns the timer */
  const openIfHeldFor = (pointerId: number, ms: number): number => {
    const due = ownerWindow.performance.now() + ms;
    return ownerWindow.setTimeout(() => {
      // On a busy page the finger may have moved already: moves are delivered before a frame
      ownerWindow.requestAnimationFrame(() => {
        if (touch?.id !== pointerId) {
          return;
        }
        const wasBusy = ownerWindow.performance.now() - due > BUSY_MS;
        if (wasBusy && ms === LONG_PRESS_MS) {
          touch.timer = openIfHeldFor(pointerId, RELEASE_WAIT_MS);
        } else {
          openFromTouch(touch);
        }
      });
    }, ms);
  };

  const onPointerDown = (event: PointerEvent) => {
    lastPointerType = event.pointerType;
    cancelTouch();
    if (event.pointerType !== "touch") {
      swallowClick = false;
      return;
    }
    // Another finger makes it a pinch
    if (!event.isPrimary) {
      return;
    }
    openedBy = undefined;
    swallowClick = false;
    const { pointerId, clientX, clientY } = event;
    // Chrome sends a touch near a button to that button; the menu is for what is under the finger
    const target =
      element.ownerDocument.elementFromPoint(clientX, clientY) ?? asElement(event.target);
    if (target?.closest(CONTROL_SELECTOR) != undefined) {
      return;
    }
    touch = {
      id: pointerId,
      x: clientX,
      y: clientY,
      target,
      receiver: event.target,
      timer: openIfHeldFor(pointerId, LONG_PRESS_MS),
    };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId === openedBy) {
      event.stopPropagation();
    } else if (
      touch?.id === event.pointerId &&
      Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > TOUCH_MOVE_PX
    ) {
      cancelTouch();
    }
  };
  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId === openedBy) {
      event.stopPropagation();
      openedBy = undefined;
    } else if (touch?.id === event.pointerId) {
      cancelTouch();
    }
  };
  const onTouchMove = (event: TouchEvent) => {
    if (openedBy != undefined) {
      event.stopPropagation();
      event.preventDefault();
    }
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (swallowClick) {
      event.preventDefault();
    }
  };
  const onClick = (event: MouseEvent) => {
    if (swallowClick) {
      swallowClick = false;
      event.stopPropagation();
      event.preventDefault();
    }
  };

  // macOS fires contextmenu when the button goes down, so a mouse's menu waits for the release
  const onMouseDown = (event: MouseEvent) => {
    rightDown = event.button === 2 ? { x: event.clientX, y: event.clientY } : undefined;
  };
  const onMouseMove = (event: MouseEvent) => {
    if (
      rightDown &&
      Math.hypot(event.clientX - rightDown.x, event.clientY - rightDown.y) > MOUSE_MOVE_PX
    ) {
      rightDown = undefined;
    }
  };
  const onMouseUp = (event: MouseEvent) => {
    if (event.button === 2 && rightDown) {
      rightDown = undefined;
      const { clientX, clientY } = event;
      const target = asElement(event.target);
      if (target?.closest(TEXT_FIELD_SELECTOR) == undefined) {
        onPress({ clientX, clientY, target });
      }
    }
  };
  const onContextMenu = (event: MouseEvent) => {
    const { clientX, clientY } = event;
    const target = asElement(event.target);
    if (target?.closest(TEXT_FIELD_SELECTOR) != undefined) {
      return;
    }
    event.preventDefault();
    // Browsers that send a PointerEvent say what it was; a keyboard's menu key has an empty type
    const pointerType =
      "pointerType" in event && typeof event.pointerType === "string" && event.pointerType !== ""
        ? event.pointerType
        : lastPointerType;
    if (pointerType === "mouse" || swallowClick) {
      return;
    }
    // Android's own long press can come before the timer
    if (touch) {
      openFromTouch(touch);
    } else {
      onPress({ clientX, clientY, target });
    }
  };

  element.addEventListener("pointerdown", onPointerDown, capture);
  element.addEventListener("pointermove", onPointerMove, capture);
  element.addEventListener("pointerup", onPointerEnd, capture);
  element.addEventListener("pointercancel", onPointerEnd, capture);
  element.addEventListener("touchmove", onTouchMove, { ...capture, passive: false });
  element.addEventListener("touchend", onTouchEnd, { ...capture, passive: false });
  element.addEventListener("click", onClick, capture);
  element.addEventListener("mousedown", onMouseDown, { signal: controller.signal });
  element.addEventListener("mousemove", onMouseMove, { signal: controller.signal });
  element.addEventListener("mouseup", onMouseUp, { signal: controller.signal });
  element.addEventListener("contextmenu", onContextMenu, { signal: controller.signal });
  return () => {
    cancelTouch();
    controller.abort();
  };
}
