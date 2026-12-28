/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom";

import { act, fireEvent, render, screen } from "@testing-library/react";
import EventEmitter from "eventemitter3";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { PixelReadout } from "./PixelReadout";
import type { Renderer } from "./Renderer";
import type { PixelValue } from "./renderables/Images/pixelValue";

const IMAGE = { topic: "/depth", width: 100, height: 80 };

/** Reads pixel (5, 6) of a 100x80 image drawn at one CSS pixel per image pixel */
function setup(value: PixelValue = { type: "number", value: 1234, encoding: "16UC1" }) {
  const events = new EventEmitter();
  const state: { image: typeof IMAGE | undefined; value: PixelValue | undefined } = {
    image: IMAGE,
    value,
  };
  const imageMode = {
    shownImage: () => state.image,
    readPixel: vi.fn(() => state.value),
    pixelOnCanvas: ({ x, y }: { x: number; y: number }) => ({ x, y, size: 1 }),
  };
  const renderer = Object.assign(events, {
    getImageMode: () => imageMode,
    ownerWindow: window,
  }) as unknown as Renderer;
  const panel = document.createElement("div");
  const isHovered = vi.spyOn(panel, "matches").mockReturnValue(true);
  Object.assign(renderer, {
    gl: { domElement: panel.appendChild(document.createElement("canvas")) },
  });
  const onClose = vi.fn();
  render(
    <ThemeProvider isDark>
      <PixelReadout renderer={renderer} pixel={{ ...IMAGE, x: 5, y: 6 }} onClose={onClose} />
    </ThemeProvider>,
  );
  return {
    state,
    imageMode,
    onClose,
    isHovered,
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

const value = () => screen.getByTestId("pixel-value").textContent;

describe("<PixelReadout />", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks the pixel and shows its value", () => {
    setup();
    expect(screen.getByTestId("pixel-position").textContent).toBe("x 5   y 6 ");
    expect(value()).toBe("1234 ");
    expect(screen.getByText("16UC1")).toBeInTheDocument();
    expect(screen.getByTestId("pixel-marker")).toBeVisible();
  });

  it("updates at a readable rate and always ends on the last value", () => {
    const { state, imageMode, frame, wait } = setup();
    imageMode.readPixel.mockClear();
    for (let i = 0; i < 60; i++) {
      state.value = { type: "number", value: i, encoding: "16UC1" };
      frame();
      wait(1000 / 60);
    }
    expect(imageMode.readPixel.mock.calls.length).toBeLessThanOrEqual(11);
    wait(100);
    expect(value()).toBe("59   ");
  });

  it("closes with its button and with Escape over its panel", () => {
    const { onClose, isHovered } = setup();
    const input = document.body.appendChild(document.createElement("input"));
    onTestFinished(() => {
      input.remove();
    });
    fireEvent.keyDown(document.body, { key: "a" });
    fireEvent.keyDown(input, { key: "Escape" });
    isHovered.mockReturnValueOnce(false);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Stop reading this pixel" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("keeps its layout without an image and closes when the image size changes", () => {
    const { state, onClose, frame, wait } = setup({ type: "color", r: 1, g: 20, b: 255 });
    expect(value()).toBe("R 1   G 20  B 255");

    state.image = undefined;
    state.value = undefined;
    frame();
    wait(100);
    expect(value()).toBe("R –   G –   B –  ");
    expect(onClose).not.toHaveBeenCalled();

    state.image = { ...IMAGE, width: 50 };
    frame();
    wait(100);
    expect(onClose).toHaveBeenCalled();
  });

  it("shows floats without the noise of 32-bit rounding", () => {
    setup({ type: "number", value: Math.fround(2.345), encoding: "32FC1", unit: "m" });
    expect(value().trim()).toBe("2.345");
    expect(screen.getByText("m")).toBeInTheDocument();
  });
});
