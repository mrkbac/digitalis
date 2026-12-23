/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";
import { EventEmitter } from "eventemitter3";

import { PlayheadDots } from "./PlayheadDots";
import type { PlotCoordinator } from "./PlotCoordinator";
import type { PlotCoordinatorEventTypes } from "./types";
import "@testing-library/jest-dom/vitest";

describe("PlayheadDots", () => {
  it("draws a dot where the coordinator puts each series", () => {
    const coordinator = new EventEmitter<PlotCoordinatorEventTypes>();
    const { unmount } = render(<PlayheadDots coordinator={coordinator as PlotCoordinator} />);
    expect(screen.queryByTestId("playhead-dot")).not.toBeInTheDocument();

    act(() => {
      coordinator.emit("playheadPointsChanged", [
        { configIndex: 1, color: "rgb(255, 0, 0)", left: 12, top: 34 },
      ]);
    });
    expect(screen.getByTestId("playhead-dot")).toHaveStyle({
      backgroundColor: "rgb(255, 0, 0)",
      transform: "translate(12px, 34px)",
    });

    act(() => {
      coordinator.emit("playheadPointsChanged", []);
    });
    expect(screen.queryByTestId("playhead-dot")).not.toBeInTheDocument();

    unmount();
    expect(coordinator.listenerCount("playheadPointsChanged")).toBe(0);
  });
});
