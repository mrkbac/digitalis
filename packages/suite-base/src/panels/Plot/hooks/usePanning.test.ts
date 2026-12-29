/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { renderHook } from "@testing-library/react";

import { PlotCoordinator } from "@digitalis/suite-base/panels/Plot/PlotCoordinator";

import usePanning from "./usePanning";

// jsdom has no PointerEvent; a MouseEvent with a pointer event type reaches the same listeners.
function pointer(
  target: HTMLElement,
  type: string,
  clientX: number,
  clientY: number,
  {
    buttons = type === "pointerup" ? 0 : 1,
    pointerId = 1,
    pointerType = "mouse",
  }: { buttons?: number; pointerId?: number; pointerType?: string } = {},
): void {
  const event = new MouseEvent(type, { clientX, clientY, button: 0, buttons, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "isPrimary", { value: pointerId === 1 });
  target.dispatchEvent(event);
}

describe("usePanning", () => {
  function setup({ withCanvas = true, withCoordinator = true } = {}) {
    const canvasDiv = withCanvas ? document.createElement("div") : null;
    if (canvasDiv) {
      // Only an element in the document can capture the pointer
      document.body.append(canvasDiv);
    }
    const addInteractionEvent = vi.fn();
    const pinch = vi.fn();
    const coordinator = withCoordinator
      ? ({ addInteractionEvent, pinch } as unknown as PlotCoordinator)
      : undefined;
    const draggingRef = { current: false };
    const hook = renderHook(() => {
      usePanning(canvasDiv, coordinator, draggingRef);
    });
    return { ...hook, canvasDiv: canvasDiv!, addInteractionEvent, pinch, draggingRef };
  }

  it("ignores moves below the threshold", () => {
    const { canvasDiv, addInteractionEvent, draggingRef } = setup();

    pointer(canvasDiv, "pointerdown", 100, 100);
    pointer(canvasDiv, "pointermove", 105, 105);
    pointer(canvasDiv, "pointerup", 105, 105);

    expect(addInteractionEvent).not.toHaveBeenCalled();
    expect(draggingRef.current).toBe(false);
  });

  it("reports panstart, panmove and panend with deltas from the pointerdown position", () => {
    vi.useFakeTimers();
    const { canvasDiv, addInteractionEvent, draggingRef } = setup();

    pointer(canvasDiv, "pointerdown", 100, 100);
    pointer(canvasDiv, "pointermove", 120, 90);
    expect(draggingRef.current).toBe(true);
    pointer(canvasDiv, "pointermove", 130, 80);
    pointer(canvasDiv, "pointerup", 140, 70);

    expect(addInteractionEvent.mock.calls.map(([event]) => event)).toEqual([
      { type: "panstart", deltaX: 20, deltaY: -10 },
      { type: "panmove", deltaX: 30, deltaY: -20 },
      { type: "panend" },
    ]);

    // Reset after the click handler had a chance to see the drag
    expect(draggingRef.current).toBe(true);
    vi.runAllTimers();
    expect(draggingRef.current).toBe(false);
    vi.useRealTimers();
  });

  it("turns a one-finger pan into a pinch when a second finger touches down", () => {
    vi.useFakeTimers();
    const { canvasDiv, addInteractionEvent, pinch, draggingRef } = setup();
    const touch = (type: string, pointerId: number, x: number, y: number) => {
      pointer(canvasDiv, type, x, y, { pointerId, pointerType: "touch" });
    };

    touch("pointerdown", 1, 100, 100);
    touch("pointermove", 1, 120, 100);
    touch("pointerdown", 2, 220, 100);
    // Spread the fingers: the first one stays, so the pan must not move on
    touch("pointermove", 2, 320, 100);
    touch("pointermove", 1, 120, 100);

    expect(addInteractionEvent.mock.calls.map(([event]) => event)).toEqual([
      { type: "panstart", deltaX: 20, deltaY: 0 },
      { type: "panend" },
    ]);
    expect(pinch).toHaveBeenCalledTimes(2);
    expect(pinch.mock.calls[0]![0]).toMatchObject({ center: { x: 220, y: 100 }, scale: 2 });
    expect(pinch.mock.calls[0]![1]).toEqual({ left: 0, top: 0 });

    // The click as the fingers lift must not seek
    touch("pointerup", 2, 320, 100);
    touch("pointerup", 1, 120, 100);
    expect(draggingRef.current).toBe(true);
    vi.runAllTimers();
    expect(draggingRef.current).toBe(false);
    vi.useRealTimers();
  });

  it("does not pan on hover after a press was released outside the element", () => {
    const { canvasDiv, addInteractionEvent } = setup();

    pointer(canvasDiv, "pointerdown", 100, 100);
    // released outside: no pointerup reaches the element, the next move has no button held
    pointer(canvasDiv, "pointermove", 200, 200, { buttons: 0 });
    pointer(canvasDiv, "pointermove", 300, 300, { buttons: 0 });

    expect(addInteractionEvent).not.toHaveBeenCalled();
  });

  it("stops listening on unmount", () => {
    const { canvasDiv, addInteractionEvent, unmount } = setup();

    unmount();
    pointer(canvasDiv, "pointerdown", 100, 100);
    pointer(canvasDiv, "pointermove", 200, 200);

    expect(addInteractionEvent).not.toHaveBeenCalled();
    expect(canvasDiv.style.touchAction).not.toBe("none");
  });

  it("does nothing without a canvas or a coordinator", () => {
    expect(() => setup({ withCanvas: false })).not.toThrow();
    const { canvasDiv, addInteractionEvent } = setup({ withCoordinator: false });
    pointer(canvasDiv, "pointerdown", 100, 100);
    pointer(canvasDiv, "pointermove", 200, 200);
    expect(addInteractionEvent).not.toHaveBeenCalled();
  });
});
