/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";
import { EventEmitter } from "eventemitter3";

import type { PlotCoordinator } from "./PlotCoordinator";
import { RangeStatsTable } from "./RangeStats";
import type { PlotCoordinatorEventTypes } from "./types";
import "@testing-library/jest-dom/vitest";

const stat = { configIndex: 0, count: 3, min: -1, max: 4, mean: 1, rms: 2, std: 1 };

describe("RangeStatsTable", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the visible range until both markers are set, at most once per interval", async () => {
    const getRangeStats = vi.fn().mockResolvedValue([stat]);
    const coordinator = Object.assign(new EventEmitter<PlotCoordinatorEventTypes>(), {
      getRangeStats,
    });
    const props = {
      coordinator: coordinator as unknown as PlotCoordinator,
      labelsByConfigIndex: { 0: "/a.x" },
      colorsByConfigIndex: { 0: "red" },
    };
    const markerA = { xValue: 5, seriesValues: [] };
    const { rerender, unmount } = render(
      <RangeStatsTable {...props} markerA={markerA} markerB={undefined} />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId("plot-range-stats")).toHaveTextContent("Visible range");
    // Peak to peak
    expect(screen.getByText("5.0000")).toBeInTheDocument();

    // WHEN the view moves several times right after
    for (let i = 0; i < 5; i++) {
      coordinator.emit("xScaleChanged", undefined);
    }
    expect(getRangeStats).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    // THEN one update follows
    expect(getRangeStats.mock.calls).toEqual([[undefined], [undefined]]);

    // WHEN the second marker is set before the first
    rerender(
      <RangeStatsTable {...props} markerA={markerA} markerB={{ xValue: 2, seriesValues: [] }} />,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRangeStats).toHaveBeenLastCalledWith({ min: 2, max: 5 });
    expect(screen.getByTestId("plot-range-stats")).toHaveTextContent("Between markers");

    unmount();
    expect(coordinator.listenerCount("xScaleChanged")).toBe(0);
  });
});
