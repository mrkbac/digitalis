/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";

import { act, fireEvent, render, screen } from "@testing-library/react";
import EventEmitter from "eventemitter3";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { PixelReadout } from "./PixelReadout";
import type { Renderer } from "./Renderer";
import type { PixelValue } from "./renderables/Images/pixelValue";

/** A 100x80 image drawn at one CSS pixel per image pixel */
function setup({ isInspecting = false } = {}) {
  const input = new EventEmitter();
  const events = new EventEmitter();
  const image = { topic: "/depth", width: 100, height: 80 };
  const state = {
    image: image as typeof image | undefined,
    value: { type: "number", value: 1234, encoding: "16UC1" } as PixelValue | undefined,
  };
  const imageMode = {
    shownImage: () => state.image,
    pixelAt: ({ x, y }: { x: number; y: number }) =>
      state.image && x < 100 && y < 80 ? { ...state.image, x, y } : undefined,
    readPixel: vi.fn(() => state.value),
    pixelOnCanvas: ({ x, y }: { x: number; y: number }) => ({ x, y, size: 1 }),
  };
  const canvas = document.createElement("canvas");
  const renderer = Object.assign(events, {
    input,
    getImageMode: () => imageMode,
  }) as unknown as Renderer;
  const readout = (shownCanvas: HTMLCanvasElement) => (
    <ThemeProvider isDark>
      <PixelReadout renderer={renderer} canvas={shownCanvas} isInspecting={isInspecting} />
    </ThemeProvider>
  );
  const view = render(readout(canvas));

  const emit = (name: string, x: number, y: number, pointerType: string, timeStamp = 0) => {
    act(() => {
      input.emit(name, { x, y }, undefined, { pointerType, timeStamp });
    });
  };
  return {
    state,
    imageMode,
    canvas,
    unmount: view.unmount,
    replaceCanvas: () => {
      view.rerender(readout(document.createElement("canvas")));
    },
    move: (x: number, y: number, pointerType = "mouse") => {
      emit("mousemove", x, y, pointerType);
    },
    click: (x: number, y: number, pointerType = "mouse", heldMs = 0) => {
      emit("mousedown", x, y, pointerType, 1000);
      emit("click", x, y, pointerType, 1000 + heldMs);
    },
    doubleTap: () => {
      act(() => {
        input.emit("doubletap", { x: 0, y: 0 });
      });
    },
    frame: () => {
      act(() => {
        events.emit("endFrame", 0n, renderer);
      });
    },
    wait: (ms: number) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    },
  };
}

const position = () => screen.queryByTestId("pixel-position")?.textContent;
const value = () => screen.getByTestId("pixel-value").textContent;

describe("<PixelReadout />", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the pixel under the mouse until the mouse leaves", () => {
    const { move, canvas } = setup();
    expect(position()).toBeUndefined();

    move(12, 34);
    expect(position()).toBe("x 12  y 34");
    expect(value()).toBe("1234 ");
    expect(screen.getByText("16UC1")).toBeInTheDocument();
    expect(screen.getByTestId("pixel-marker")).not.toBeVisible();

    act(() => {
      canvas.dispatchEvent(new Event("pointerleave"));
    });
    expect(position()).toBeUndefined();
  });

  it("follows the mouse quickly while images play", () => {
    const { move, frame, wait } = setup();
    move(1, 1);
    move(12, 34);
    frame();
    wait(40);
    expect(position()).toBe("x 12  y 34");
  });

  it("does not read pixels a finger moves over", () => {
    const { move } = setup();
    move(12, 34, "touch");
    expect(position()).toBeUndefined();
  });

  it("keeps a tapped pixel, updates it at a readable rate and always ends on the last value", () => {
    const { state, imageMode, click, frame, wait } = setup();
    click(5, 6, "touch");
    expect(screen.getByTestId("pixel-marker")).toBeVisible();

    imageMode.readPixel.mockClear();
    for (let i = 0; i < 60; i++) {
      state.value = { type: "number", value: i, encoding: "16UC1" };
      frame();
      wait(1000 / 60);
    }
    expect(imageMode.readPixel.mock.calls.length).toBeLessThanOrEqual(11);
    wait(100);
    expect(value()).toBe("59   ");
    expect(position()).toBe("x 5   y 6 ");
  });

  it("does not read a kept pixel again for every mouse move", () => {
    const { imageMode, click, move, wait } = setup();
    click(5, 6);
    imageMode.readPixel.mockClear();
    for (let i = 0; i < 10; i++) {
      wait(40);
      move(20 + i, 20);
    }
    expect(imageMode.readPixel).not.toHaveBeenCalled();
  });

  it("removes the marker with the reading when the canvas is replaced", () => {
    const { click, replaceCanvas } = setup();
    click(5, 6);
    expect(screen.getByTestId("pixel-marker")).toBeVisible();
    replaceCanvas();
    expect(position()).toBeUndefined();
    expect(screen.getByTestId("pixel-marker")).not.toBeVisible();
  });

  it("removes the pixel when it is tapped again, closed, or the tap is beside the image", () => {
    const { click } = setup();
    const removals = [
      () => {
        click(55, 60, "touch");
      },
      () => {
        click(200, 200, "touch");
      },
      () => {
        fireEvent.click(screen.getByRole("button", { name: "Stop reading this pixel" }));
      },
    ];
    for (const remove of removals) {
      click(50, 50, "touch");
      expect(position()).toBe("x 50  y 50");
      remove();
      expect(position()).toBeUndefined();
      expect(screen.getByTestId("pixel-marker")).not.toBeVisible();
    }
  });

  it("leaves double taps, long presses and object inspection alone", () => {
    const { click, doubleTap, unmount } = setup();
    click(50, 50, "touch");
    doubleTap();
    expect(position()).toBeUndefined();

    click(50, 50, "touch", 800);
    expect(position()).toBeUndefined();
    unmount();

    const inspecting = setup({ isInspecting: true });
    inspecting.click(50, 50);
    inspecting.move(50, 50);
    expect(position()).toBeUndefined();
  });

  it("keeps its layout without an image and forgets the pixel when the image size changes", () => {
    const { state, click, frame, wait } = setup();
    state.value = { type: "color", r: 1, g: 20, b: 255 };
    click(50, 50);
    expect(value()).toBe("R 1   G 20  B 255");

    state.image = undefined;
    state.value = undefined;
    wait(100);
    frame();
    expect(value()).toBe("R –   G –   B –  ");

    state.image = { topic: "/depth", width: 50, height: 40 };
    wait(100);
    frame();
    expect(position()).toBeUndefined();
  });

  it("shows floats without the noise of 32-bit rounding", () => {
    const { state, move } = setup();
    state.value = { type: "number", value: Math.fround(2.345), encoding: "32FC1", unit: "m" };
    move(1, 1);
    expect(value().trim()).toBe("2.345");
    expect(screen.getByText("m")).toBeInTheDocument();
  });
});
