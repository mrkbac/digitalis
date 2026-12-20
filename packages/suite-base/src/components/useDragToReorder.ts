// SPDX-License-Identifier: MPL-2.0

import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { useLatest } from "@digitalis/hooks";
import { moveInOrder } from "@digitalis/suite-base/util/layoutTree";

/** How long a finger rests on a tile before it can be dragged; moving sooner scrolls. */
export const LONG_PRESS_MS = 400;

/** Neighbors slide out of the way. */
const SHIFT_TIMING: KeyframeAnimationOptions = {
  duration: 220,
  easing: "cubic-bezier(0.2, 0, 0, 1)",
};
/** The dropped tile lands in its place with a small overshoot. */
const SETTLE_TIMING: KeyframeAnimationOptions = {
  duration: 340,
  easing: "cubic-bezier(0.34, 1.45, 0.64, 1)",
};
/** A finger this close to the top or bottom edge scrolls the list. */
const EDGE_PX = 48;
const MAX_SCROLL_PX_PER_FRAME = 14;

const HAPTIC_LIFT_MS = 12;
const HAPTIC_STEP_MS = 6;
const HAPTIC_DROP_MS = 18;

export type DragState = {
  id: string;
  /** Tile ids in the order to draw them: the dragged tile already sits where it would land. */
  order: readonly string[];
  /** Tiles the dragged one can move among (itself included). */
  allowed: ReadonlySet<string>;
};

type Point = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };

type Active = {
  id: string;
  order0: readonly string[];
  order: readonly string[];
  allowed: ReadonlySet<string>;
  /** Where in its tile the pointer grabbed it. */
  grab: Point;
  pointer: Point;
  scrollFrame?: number;
};

const tilesOf = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>("[data-tile-id]"),
];

const findTile = (container: HTMLElement | undefined, id: string) =>
  container == undefined ? undefined : tilesOf(container).find((el) => el.dataset.tileId === id);

const contains = (box: Box, { x, y }: Point) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;

/** The tile's place in the grid, ignoring its transform: stable while tiles animate. */
function layoutBox(container: HTMLElement, el: HTMLElement): Box {
  const rect = container.getBoundingClientRect();
  const left = rect.left + container.clientLeft + el.offsetLeft - container.scrollLeft;
  const top = rect.top + container.clientTop + el.offsetTop - container.scrollTop;
  return { left, top, right: left + el.offsetWidth, bottom: top + el.offsetHeight };
}

const center = (rect: DOMRect): Point => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2,
});

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function vibrate(ms: number) {
  try {
    // Not on iOS; Android buzzes
    if ("vibrate" in navigator) {
      navigator.vibrate(ms);
    }
  } catch {
    // Blocked before the first tap: no buzz, nothing else changes
  }
}

/**
 * Drag a tile (`data-tile-id`) of the returned ref's element to reorder: by touch after a long
 * press, so a swipe still scrolls; by mouse right away. The lifted tile follows the pointer, the
 * tiles it can move among slide out of its way, and on release it settles into its new place. A
 * release outside the list puts everything back. The click that ends a drag is swallowed, so
 * dropping doesn't also open the tile.
 *
 * `onMove(id, targetId)` moves `id` to the place `targetId` had; `canMove` limits which tiles a
 * dragged one can trade places with.
 */
export function useDragToReorder({
  canMove,
  onMove,
}: {
  canMove: (id: string, targetId: string) => boolean;
  onMove: (id: string, targetId: string) => void;
}): {
  ref: (container: HTMLElement | null) => (() => void) | undefined;
  drag: DragState | undefined;
  /** The tile a finger rests on, before the long press lifts it. */
  pressingId: string | undefined;
} {
  const [drag, setDrag] = useState<DragState>();
  const [pressingId, setPressingId] = useState<string>();
  const callbacks = useLatest({ canMove, onMove });
  const containerRef = useRef<HTMLElement>(undefined);
  const activeRef = useRef<Active>(undefined);
  /** Where each tile was drawn before the next render moves it. */
  const flipFromRef = useRef<Map<string, DOMRect>>(undefined);
  const settlingIdRef = useRef<string>(undefined);
  const animations = useRef(new WeakMap<HTMLElement, Animation>());

  /** Keep the lifted tile under the pointer, wherever its place in the grid is now. */
  const positionDragged = useCallback(() => {
    const container = containerRef.current;
    const active = activeRef.current;
    const el = active && findTile(container, active.id);
    if (!container || !active || !el) {
      return;
    }
    const box = layoutBox(container, el);
    const dx = active.pointer.x - active.grab.x - box.left;
    const dy = active.pointer.y - active.grab.y - box.top;
    el.style.transform = `translate(${dx}px, ${dy}px)`;
  }, []);

  // Each render that moved tiles: slide them from where they were drawn to their new place
  useLayoutEffect(() => {
    positionDragged();
    const container = containerRef.current;
    const from = flipFromRef.current;
    if (!container || !from) {
      return;
    }
    flipFromRef.current = undefined;
    const settlingId = settlingIdRef.current;
    settlingIdRef.current = undefined;
    const reduced = prefersReducedMotion();
    for (const el of tilesOf(container)) {
      const id = el.dataset.tileId!;
      const first = from.get(id);
      if (id === activeRef.current?.id || !first || typeof el.animate !== "function") {
        continue;
      }
      animations.current.get(el)?.cancel();
      animations.current.delete(el);
      const last = el.getBoundingClientRect();
      // Centers: the lifted tile is scaled up, around its center
      const dx = center(first).x - center(last).x;
      const dy = center(first).y - center(last).y;
      if (reduced || Math.hypot(dx, dy) < 0.5) {
        continue;
      }
      const animation = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        id === settlingId ? SETTLE_TIMING : SHIFT_TIMING,
      );
      animations.current.set(el, animation);
    }
  });

  const ref = useCallback(
    (container: HTMLElement | null) => {
      if (!container) {
        return undefined;
      }
      containerRef.current = container;
      let pending:
        | { id: string; x: number; y: number; timer?: ReturnType<typeof setTimeout> }
        | undefined;
      let swallowClickUntil = 0;

      /** Remember where every tile is drawn, so the next render can animate from there. */
      const snapshot = () => {
        flipFromRef.current = new Map(
          tilesOf(container).map((el) => [el.dataset.tileId!, el.getBoundingClientRect()]),
        );
      };
      const tileAt = (point: Point) =>
        tilesOf(container).find((el) => contains(layoutBox(container, el), point))?.dataset.tileId;
      const publish = (active: Active) => {
        setDrag({ id: active.id, order: active.order, allowed: active.allowed });
      };

      const stopScrolling = (active: Active) => {
        if (active.scrollFrame != undefined) {
          cancelAnimationFrame(active.scrollFrame);
          active.scrollFrame = undefined;
        }
      };
      /** Near the top or bottom edge, scroll the list a bit every frame. */
      const autoScroll = (active: Active) => {
        const rect = container.getBoundingClientRect();
        const { y } = active.pointer;
        const depth =
          y < rect.top + EDGE_PX
            ? y - (rect.top + EDGE_PX)
            : y > rect.bottom - EDGE_PX
              ? y - (rect.bottom - EDGE_PX)
              : 0;
        stopScrolling(active);
        if (depth === 0 || typeof requestAnimationFrame !== "function") {
          return;
        }
        active.scrollFrame = requestAnimationFrame(() => {
          active.scrollFrame = undefined;
          const before = container.scrollTop;
          container.scrollTop +=
            Math.max(-1, Math.min(1, depth / EDGE_PX)) * MAX_SCROLL_PX_PER_FRAME;
          if (container.scrollTop !== before && activeRef.current === active) {
            moveTo(active.pointer);
          }
        });
      };

      const start = (id: string, at: Point) => {
        const el = findTile(container, id);
        if (!el) {
          return;
        }
        const box = layoutBox(container, el);
        const order0 = tilesOf(container).map((other) => other.dataset.tileId!);
        const active: Active = {
          id,
          order0,
          order: order0,
          allowed: new Set(
            order0.filter((other) => other === id || callbacks.current.canMove(id, other)),
          ),
          grab: { x: at.x - box.left, y: at.y - box.top },
          pointer: at,
        };
        activeRef.current = active;
        setPressingId(undefined);
        publish(active);
        vibrate(HAPTIC_LIFT_MS);
      };

      function moveTo(point: Point) {
        const active = activeRef.current;
        if (!active) {
          return;
        }
        active.pointer = point;
        positionDragged();
        const overId = tileAt(point);
        // Gaps and tiles of other containers keep the order it has
        if (overId != undefined && overId !== active.id && active.allowed.has(overId)) {
          snapshot();
          active.order = moveInOrder(active.order, active.id, overId, (other) =>
            active.allowed.has(other),
          );
          publish(active);
          vibrate(HAPTIC_STEP_MS);
        }
        autoScroll(active);
      }

      const end = ({ drop }: { drop: boolean }) => {
        clearTimeout(pending?.timer);
        pending = undefined;
        setPressingId(undefined);
        const active = activeRef.current;
        if (!active) {
          return;
        }
        stopScrolling(active);
        activeRef.current = undefined;
        // A release outside the list puts the tile back
        const inside = drop && contains(container.getBoundingClientRect(), active.pointer);
        snapshot();
        settlingIdRef.current = active.id;
        const el = findTile(container, active.id);
        if (el) {
          el.style.transform = "";
        }
        if (inside) {
          // The place it took among the tiles it could move among
          const allowed0 = active.order0.filter((id) => active.allowed.has(id));
          const allowedNow = active.order.filter((id) => active.allowed.has(id));
          const targetId = allowed0[allowedNow.indexOf(active.id)];
          if (targetId != undefined && targetId !== active.id) {
            callbacks.current.onMove(active.id, targetId);
          }
          vibrate(HAPTIC_DROP_MS);
          // The release (in place too) also clicks the tile under it; one outside leaves clicks
          swallowClickUntil = performance.now() + 500;
        }
        setDrag(undefined);
      };
      const press = (x: number, y: number) => {
        const id = tileAt({ x, y });
        return id == undefined ? undefined : { id, x, y };
      };
      const movedFar = (x: number, y: number, limit: number) =>
        pending != undefined && Math.hypot(x - pending.x, y - pending.y) > limit;

      const onTouchStart = (event: TouchEvent) => {
        const touch = event.touches[0];
        end({ drop: false });
        if (event.touches.length !== 1 || !touch) {
          return;
        }
        pending = press(touch.clientX, touch.clientY);
        if (pending) {
          const { id, x, y } = pending;
          setPressingId(id);
          pending.timer = setTimeout(() => {
            start(id, { x, y });
          }, LONG_PRESS_MS);
        }
      };
      const onTouchMove = (event: TouchEvent) => {
        const touch = event.touches[0];
        if (!touch) {
          return;
        }
        if (activeRef.current) {
          event.preventDefault(); // no scrolling while dragging
          moveTo({ x: touch.clientX, y: touch.clientY });
        } else if (movedFar(touch.clientX, touch.clientY, 10)) {
          end({ drop: false }); // a swipe: let it scroll
        }
      };
      const onTouchEnd = (event: TouchEvent) => {
        // Where the finger lifted, though it may not have moved since the long press began
        const touch = event.changedTouches[0];
        if (touch) {
          moveTo({ x: touch.clientX, y: touch.clientY });
        }
        end({ drop: true });
      };
      const onTouchCancel = () => {
        end({ drop: false });
      };
      const onPointerDown = (event: PointerEvent) => {
        if (event.pointerType === "mouse" && event.button === 0) {
          pending = press(event.clientX, event.clientY);
        }
      };
      const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType !== "mouse") {
          return;
        }
        // Released where no pointerup reached us (outside the window): no drop
        if (event.buttons === 0) {
          end({ drop: false });
          return;
        }
        if (!activeRef.current && pending && movedFar(event.clientX, event.clientY, 5)) {
          start(pending.id, { x: pending.x, y: pending.y });
          // Moves and the release outside the overview still come here
          container.setPointerCapture(event.pointerId);
        }
        moveTo({ x: event.clientX, y: event.clientY });
      };
      const onPointerUp = (event: PointerEvent) => {
        if (event.pointerType === "mouse") {
          end({ drop: true });
        }
      };
      const onPointerCancel = (event: PointerEvent) => {
        if (event.pointerType === "mouse") {
          end({ drop: false });
        }
      };
      const onClick = (event: MouseEvent) => {
        if (performance.now() < swallowClickUntil) {
          event.preventDefault();
          event.stopPropagation();
        }
      };
      const onContextMenu = (event: Event) => {
        if (pending || activeRef.current) {
          event.preventDefault(); // the long press, not a menu
        }
      };
      const listeners: [string, (event: never) => void, AddEventListenerOptions?][] = [
        ["touchstart", onTouchStart, { passive: true }],
        ["touchmove", onTouchMove, { passive: false }],
        ["touchend", onTouchEnd],
        ["touchcancel", onTouchCancel],
        ["pointerdown", onPointerDown],
        ["pointermove", onPointerMove],
        ["pointerup", onPointerUp],
        ["pointercancel", onPointerCancel],
        ["click", onClick, { capture: true }],
        ["contextmenu", onContextMenu],
      ];
      for (const [type, listener, options] of listeners) {
        container.addEventListener(type, listener as EventListener, options);
      }
      return () => {
        // The drawer closed mid-drag
        clearTimeout(pending?.timer);
        if (activeRef.current) {
          stopScrolling(activeRef.current);
          activeRef.current = undefined;
        }
        containerRef.current = undefined;
        flipFromRef.current = undefined;
        setDrag(undefined);
        setPressingId(undefined);
        for (const [type, listener, options] of listeners) {
          container.removeEventListener(type, listener as EventListener, options);
        }
      };
    },
    [callbacks, positionDragged],
  );
  return { ref, drag, pressingId };
}
