// SPDX-License-Identifier: MPL-2.0

import type { InteractionEvent, ZoomMode } from "@digitalis/suite-base/panels/Plot/types";
import type { PinchEvent } from "@digitalis/suite-base/util/listenForPinch";

/**
 * Two-finger touch gesture: zoom around the midpoint like the wheel does, and pan with it. An
 * x-only zoom mode pans only x, so y stays as it is while pinching along time.
 */
export function pinchEvents(
  { center, deltaX, deltaY, scale }: PinchEvent,
  boundingClientRect: { left: number; top: number },
  zoomMode: ZoomMode,
): InteractionEvent[] {
  return [
    { type: "scroll", deltaX: -deltaX, deltaY: zoomMode === "x" ? 0 : -deltaY },
    {
      type: "wheel",
      deltaY: scale > 1 ? -1 : 1,
      span: 1 / scale,
      clientX: center.x,
      clientY: center.y,
      boundingClientRect,
    },
  ];
}
