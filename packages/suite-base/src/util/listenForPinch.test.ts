/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { listenForPinch, PinchEvent } from "./listenForPinch";

// jsdom has no PointerEvent; a MouseEvent with pointer fields reaches the same listeners.
function touchPointer(
  target: EventTarget,
  type: string,
  pointerId: number,
  clientX: number,
  clientY: number,
  { pointerType = "touch", timeStamp }: { pointerType?: string; timeStamp?: number } = {},
): void {
  const event = new MouseEvent(type, { clientX, clientY, button: 0, buttons: 1, bubbles: true });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "isPrimary", { value: pointerId === 1 });
  if (timeStamp != undefined) {
    Object.defineProperty(event, "timeStamp", { value: timeStamp });
  }
  target.dispatchEvent(event);
}

describe("listenForPinch", () => {
  it("reports the midpoint, its movement and the distance ratio of two touches", () => {
    const element = document.createElement("div");
    const onPinch = vi.fn();
    const remove = listenForPinch(element, onPinch);
    expect(element.style.touchAction).toBe("none");

    touchPointer(element, "pointerdown", 1, 100, 100);
    touchPointer(element, "pointerdown", 2, 200, 100);
    // One finger alone moving: midpoint 150 -> 175, distance 100 -> 150
    touchPointer(element, "pointermove", 2, 250, 100);

    expect(onPinch).toHaveBeenCalledTimes(1);
    const event = onPinch.mock.calls[0]![0];
    expect(event.center).toEqual({ x: 175, y: 100 });
    expect(event.deltaX).toBe(25);
    expect(event.deltaY).toBe(0);
    expect(event.scale).toBeCloseTo(1.5);

    // Both fingers move down together: a pure pan, relative to the previous event
    touchPointer(element, "pointermove", 1, 100, 120);
    touchPointer(element, "pointermove", 2, 250, 120);
    // (pointer events arrive one finger at a time, so the halfway step is slightly diagonal)
    const panned = onPinch.mock.calls[2]![0];
    expect(panned.center).toEqual({ x: 175, y: 120 });
    expect(panned.deltaX).toBe(0);
    expect(panned.deltaY).toBe(10);
    expect(onPinch.mock.calls[1]![0].scale * panned.scale).toBeCloseTo(1);

    // A lifted finger ends the pinch; the remaining one does nothing
    touchPointer(element, "pointerup", 2, 250, 120);
    touchPointer(element, "pointermove", 1, 50, 50);
    expect(onPinch).toHaveBeenCalledTimes(3);

    remove();
    expect(element.style.touchAction).toBe("");
  });

  it("reports a clear twist, but not the small turns of a pinch", () => {
    const element = document.createElement("div");
    const onPinch = vi.fn<(event: PinchEvent) => void>();
    listenForPinch(element, onPinch);
    /** Moves both fingers to `degrees` around the midpoint (200, 200), 100 px from it */
    const turnTo = (degrees: number, type = "pointermove") => {
      const x = 100 * Math.cos((degrees * Math.PI) / 180);
      const y = 100 * Math.sin((degrees * Math.PI) / 180);
      touchPointer(element, type, 1, 200 - x, 200 - y);
      touchPointer(element, type, 2, 200 + x, 200 + y);
    };
    const reportedDegrees = () =>
      (onPinch.mock.calls.reduce((sum, [event]) => sum + event.rotation, 0) * 180) / Math.PI;

    // 25 px of travel at 100 px from the midpoint is about 14 degrees. Starts at 170 degrees, so
    // the turn also crosses the +-180 degree wrap.
    turnTo(170, "pointerdown");
    turnTo(180);
    expect(reportedDegrees()).toBe(0);
    turnTo(186);
    turnTo(206);
    expect(reportedDegrees()).toBeCloseTo(20);
    // Once twisting, turning back counts from the first degree
    turnTo(201);
    expect(reportedDegrees()).toBeCloseTo(15);

    // A new touch has to twist clearly again
    turnTo(201, "pointerup");
    onPinch.mockClear();
    turnTo(0, "pointerdown");
    turnTo(-10);
    expect(reportedDegrees()).toBe(0);
  });

  it("ignores mouse and pen pointers", () => {
    const element = document.createElement("div");
    const onPinch = vi.fn();
    listenForPinch(element, onPinch);

    touchPointer(element, "pointerdown", 1, 100, 100, { pointerType: "mouse" });
    touchPointer(element, "pointerdown", 2, 200, 100, { pointerType: "pen" });
    touchPointer(element, "pointermove", 2, 300, 100, { pointerType: "pen" });

    expect(onPinch).not.toHaveBeenCalled();
  });
});
