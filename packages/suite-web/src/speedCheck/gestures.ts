// SPDX-License-Identifier: MPL-2.0

import { SCRIPTED_POINTER_ID } from "./measure";
import { Gesture } from "./steps";

const TARGETS: Record<Exclude<Gesture, "scrub">, string> = {
  // The scene, not the map underneath
  orbit: "canvas:not(.maplibregl-canvas)",
  "plot-drag": '[data-testid="vertical-bar-wrapper"] canvas',
  "map-drag": "canvas.maplibregl-canvas",
};

export type Drag = { move: (elapsedMs: number) => void; end: () => void };

function largest(selector: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(selector)].sort(
    (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
  )[0];
}

/** Presses on the panel and drags to and fro, once per frame, like a hand would. */
export function startDrag(gesture: Exclude<Gesture, "scrub">): Drag {
  const target = largest(TARGETS[gesture]);
  if (!target) {
    throw new Error(`Nothing to drag for "${gesture}"`);
  }
  const box = target.getBoundingClientRect();
  const position = (elapsedMs: number) => {
    const turn = (elapsedMs / 1000) * Math.PI * 0.8;
    return {
      clientX: box.x + box.width * (0.5 + 0.3 * Math.sin(turn)),
      clientY: box.y + box.height * (0.5 + 0.05 * Math.sin(turn / 2)),
    };
  };
  const send = (kind: "down" | "move" | "up", elapsedMs: number) => {
    const init = {
      ...position(elapsedMs),
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: kind === "move" ? -1 : 0,
      buttons: kind === "up" ? 0 : 1,
    };
    // MapLibre listens to mouse events, everything else to pointer events
    target.dispatchEvent(
      gesture === "map-drag"
        ? new MouseEvent(`mouse${kind}`, { ...init, button: 0 })
        : new PointerEvent(`pointer${kind}`, {
            ...init,
            pointerId: SCRIPTED_POINTER_ID,
            isPrimary: true,
            pointerType: "mouse",
          }),
    );
  };
  send("down", 0);
  let last = 0;
  return {
    move: (elapsedMs) => {
      last = elapsedMs;
      send("move", elapsedMs);
    },
    end: () => {
      send("up", last);
    },
  };
}
