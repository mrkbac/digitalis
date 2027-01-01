/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { SeriesAdjustOverlay } from "./SeriesAdjustOverlay";
import { SeriesTransform } from "./utils/seriesTransform";

const axis = { min: 0, max: 300, top: 0, bottom: 300, log: false };

function setup(initial?: SeriesTransform) {
  const coordinator = {
    getSeriesYAxis: vi.fn(() => axis),
    getSeriesYRange: vi.fn(async () => ({ axis, range: { min: 0, max: 0.1 } })),
    holdYAxes: vi.fn(),
    releaseYAxes: vi.fn(),
  };
  const onChange = vi.fn<(transform: SeriesTransform) => void>();
  const onDone = vi.fn();
  const Harness = () => {
    const [transform, setTransform] = useState(initial);
    return (
      <SeriesAdjustOverlay
        coordinator={coordinator}
        configIndex={1}
        name="speed"
        color="#f00"
        transform={transform}
        onChange={(next) => {
          onChange(next);
          setTransform(next);
        }}
        onDone={onDone}
      />
    );
  };
  const view = render(<Harness />);
  return { coordinator, onChange, onDone, ...view };
}

/** jsdom has no PointerEvent fields on its own */
function pointer(
  type: string,
  clientY: number,
  init: Record<string, unknown> = {},
  target = screen.getByTestId("plot-adjust-overlay"),
) {
  const event = new MouseEvent(type, { bubbles: true, clientX: 50, clientY, buttons: 1 });
  Object.assign(event, { pointerId: 1, isPrimary: true, pointerType: "mouse", ...init });
  act(() => {
    target.dispatchEvent(event);
  });
}

describe("SeriesAdjustOverlay", () => {
  it("shifts the series with a drag", () => {
    const { onChange } = setup({ scale: 2, offset: 10 });
    pointer("pointerdown", 100);
    pointer("pointermove", 90);
    pointer("pointermove", 60);
    pointer("pointerup", 60);
    expect(onChange).toHaveBeenLastCalledWith({ scale: 2, offset: 50 });
  });

  it("does not move the series when a finger slips on a button", () => {
    const { onChange } = setup();
    const done = screen.getByRole("button", { name: "Done" });
    pointer("pointerdown", 100, {}, done);
    pointer("pointermove", 80, {}, done);
    pointer("pointerup", 80, {}, done);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("scales the series around the cursor with the wheel", () => {
    const { onChange } = setup();
    const overlay = screen.getByTestId("plot-adjust-overlay");
    fireEvent.wheel(overlay, { deltaY: -100, clientY: 200 });
    // 100 is under the cursor and stays there
    expect(onChange).toHaveBeenLastCalledWith({ scale: 1.1, offset: -10 });
    fireEvent.wheel(overlay, { deltaY: 100, clientY: 200 });
    expect(onChange).toHaveBeenLastCalledWith({ scale: 1, offset: 0 });
  });

  it("scales the series with a pinch", () => {
    const { onChange } = setup();
    const touch = (pointerId: number) => ({
      pointerId,
      pointerType: "touch",
      isPrimary: pointerId === 1,
    });
    pointer("pointerdown", 250, touch(1));
    pointer("pointerdown", 150, touch(2));
    pointer("pointermove", 50, touch(2));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ scale: 2 }));
  });

  it("fits and resets the series", async () => {
    const { onChange } = setup();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    });
    expect(onChange).toHaveBeenLastCalledWith({ scale: 2700, offset: 15 });
    expect(screen.getByTestId("plot-adjust-value")).toHaveTextContent("×2700 +15");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onChange).toHaveBeenLastCalledWith({ scale: 1, offset: 0 });
  });

  it("holds the y axes until it is done", () => {
    const { coordinator, onDone, unmount } = setup();
    expect(coordinator.holdYAxes).toHaveBeenCalled();
    expect(coordinator.releaseYAxes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalled();
    unmount();
    expect(coordinator.releaseYAxes).toHaveBeenCalledTimes(1);
  });
});
