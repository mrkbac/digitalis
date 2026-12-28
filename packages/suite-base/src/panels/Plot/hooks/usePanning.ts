// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";

import { PlotCoordinator } from "@digitalis/suite-base/panels/Plot/PlotCoordinator";
import { listenForPan } from "@digitalis/suite-base/util/listenForPan";
import { listenForPinch } from "@digitalis/suite-base/util/listenForPinch";

/** How long after the last pinch move a click is still part of the pinch */
const PINCH_CLICK_GUARD_MS = 300;

const usePanning = (
  canvasDiv: HTMLDivElement | null,
  coordinator: Pick<PlotCoordinator, "addInteractionEvent" | "pinch"> | undefined,
  draggingRef: React.RefObject<boolean>,
): void => {
  useEffect(() => {
    if (!canvasDiv || !coordinator) {
      return;
    }

    let pinchEndTimer: ReturnType<typeof setTimeout> | undefined;
    const removePinchListeners = listenForPinch(canvasDiv, (event) => {
      // The click when the fingers lift must not seek
      draggingRef.current = true;
      clearTimeout(pinchEndTimer);
      pinchEndTimer = setTimeout(() => {
        draggingRef.current = false;
      }, PINCH_CLICK_GUARD_MS);
      const rect = canvasDiv.getBoundingClientRect();
      coordinator.pinch(event, { left: rect.left, top: rect.top });
    });
    const removePanListeners = listenForPan(canvasDiv, 10, {
      onStart: ({ deltaX, deltaY }) => {
        draggingRef.current = true;
        coordinator.addInteractionEvent({ type: "panstart", deltaX, deltaY });
      },
      onMove: ({ deltaX, deltaY }) => {
        coordinator.addInteractionEvent({ type: "panmove", deltaX, deltaY });
      },
      onEnd: () => {
        coordinator.addInteractionEvent({ type: "panend" });
        // We need to do this a little bit later so that the onClick handler still sees
        // draggingRef.current===true and can skip the seek.
        setTimeout(() => {
          draggingRef.current = false;
        }, 0);
      },
    });
    return () => {
      // Reverse order, so each restores the touch-action the other found
      removePanListeners();
      removePinchListeners();
      clearTimeout(pinchEndTimer);
      draggingRef.current = false;
    };
  }, [canvasDiv, coordinator, draggingRef]);
};

export default usePanning;
