/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { Input } from "./Input";

function pointer(type: string, x: number, init: PointerEventInit = {}): PointerEvent {
  // Only a second finger is not primary
  return new PointerEvent(type, {
    clientX: x,
    clientY: 10,
    pointerId: 1,
    isPrimary: (init.pointerId ?? 1) === 1,
    bubbles: true,
    ...init,
  });
}

describe("Input", () => {
  let canvas: HTMLCanvasElement;
  let input: Input;
  let clicks: number;

  beforeEach(() => {
    const parent = document.createElement("div");
    canvas = document.createElement("canvas");
    parent.appendChild(canvas);
    document.body.appendChild(parent);
    input = new Input(canvas, () => new THREE.PerspectiveCamera());
    clicks = 0;
    input.on("click", () => clicks++);
  });

  afterEach(() => {
    input.dispose();
    canvas.parentElement?.remove();
  });

  it("turns a touch tap into a click, even though the touch handlers cancel the native one", () => {
    canvas.dispatchEvent(pointer("pointerdown", 10, { pointerType: "touch" }));
    canvas.dispatchEvent(new TouchEvent("touchstart", { cancelable: true }));
    canvas.dispatchEvent(pointer("pointerup", 14, { pointerType: "touch" }));
    expect(clicks).toBe(1);
    // A native click arriving anyway doesn't count twice
    canvas.dispatchEvent(new MouseEvent("click", { clientX: 14, clientY: 10 }));
    expect(clicks).toBe(1);
  });

  it("doesn't click after a touch drag or a pinch", () => {
    canvas.dispatchEvent(pointer("pointerdown", 10, { pointerType: "touch" }));
    canvas.dispatchEvent(pointer("pointerup", 60, { pointerType: "touch" }));

    canvas.dispatchEvent(pointer("pointerdown", 10, { pointerType: "touch", isPrimary: true }));
    canvas.dispatchEvent(pointer("pointerdown", 80, { pointerType: "touch", pointerId: 2 }));
    canvas.dispatchEvent(pointer("pointerup", 80, { pointerType: "touch", pointerId: 2 }));
    canvas.dispatchEvent(pointer("pointerup", 10, { pointerType: "touch" }));
    expect(clicks).toBe(0);
  });

  it("tells when the mouse leaves the canvas", () => {
    const left = vi.fn();
    input.on("mouseleave", left);
    canvas.dispatchEvent(new PointerEvent("pointerleave"));
    expect(left).toHaveBeenCalledTimes(1);
  });

  it("still clicks after a pointer was released outside the canvas", () => {
    canvas.dispatchEvent(pointer("pointerdown", 10, { pointerType: "mouse", isPrimary: true }));
    // Its pointerup lands elsewhere and never reaches the canvas
    canvas.dispatchEvent(
      pointer("pointerdown", 10, { pointerType: "touch", pointerId: 2, isPrimary: true }),
    );
    canvas.dispatchEvent(
      pointer("pointerup", 12, { pointerType: "touch", pointerId: 2, isPrimary: true }),
    );
    expect(clicks).toBe(1);
  });

  it("keeps mouse clicks on the native click event", () => {
    canvas.dispatchEvent(pointer("pointerdown", 10, { pointerType: "mouse" }));
    canvas.dispatchEvent(pointer("pointerup", 10, { pointerType: "mouse" }));
    expect(clicks).toBe(0);
    canvas.dispatchEvent(new MouseEvent("click", { clientX: 10, clientY: 10 }));
    expect(clicks).toBe(1);
  });

  it("emits pinch for two fingers and stops the one-finger drag", () => {
    const onDrag = vi.fn();
    const onMouseDown = vi.fn();
    const onPinch = vi.fn();
    input.on("mousedown", () => {
      input.trackDrag(onDrag);
    });
    input.on("mousedown", onMouseDown);
    input.on("pinch", onPinch);
    const touch = { pointerType: "touch" };

    canvas.dispatchEvent(pointer("pointerdown", 10, touch));
    canvas.dispatchEvent(pointer("pointermove", 20, touch));
    expect(onDrag).toHaveBeenCalledTimes(1);

    canvas.dispatchEvent(pointer("pointerdown", 60, { ...touch, pointerId: 2 }));
    canvas.dispatchEvent(pointer("pointermove", 100, { ...touch, pointerId: 2 }));

    // The second finger is no new press, and the drag no longer follows either finger
    expect(onMouseDown).toHaveBeenCalledTimes(1);
    expect(onDrag).toHaveBeenCalledTimes(1);
    expect(onPinch).toHaveBeenCalledTimes(1);
    const [center, scale, delta] = onPinch.mock.calls[0]!;
    expect(center.toArray()).toEqual([60, 10]);
    expect(scale).toBe(2);
    expect(delta.toArray()).toEqual([20, 0]);
  });

  describe("double tap", () => {
    // jsdom's PointerEvent has no settable timeStamp
    function tap(time: number, pointerType = "touch") {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = pointer(type, type === "pointerdown" ? 30 : 31, { pointerType });
        Object.defineProperty(event, "timeStamp", {
          value: type === "pointerdown" ? time : time + 50,
        });
        canvas.dispatchEvent(event);
      }
    }

    it("emits for two quick touch taps, not for mouse clicks or slow taps", () => {
      const onDoubleTap = vi.fn();
      input.on("doubletap", onDoubleTap);

      tap(0, "mouse");
      tap(100, "mouse");
      tap(1000);
      tap(2000);
      expect(onDoubleTap).not.toHaveBeenCalled();

      tap(2200);
      expect(onDoubleTap).toHaveBeenCalledTimes(1);
      expect(onDoubleTap.mock.calls[0]![0].toArray()).toEqual([31, 10]);
    });

    it("replaces the second tap's click when something listens for it", () => {
      tap(0);
      tap(200);
      expect(clicks).toBe(2);

      input.on("doubletap", () => {});
      tap(1000);
      tap(1200);
      expect(clicks).toBe(3);
    });
  });
});
