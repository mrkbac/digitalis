/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three";

import { Input } from "./Input";

function pointer(type: string, x: number, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, { clientX: x, clientY: 10, pointerId: 1, ...init });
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
});
