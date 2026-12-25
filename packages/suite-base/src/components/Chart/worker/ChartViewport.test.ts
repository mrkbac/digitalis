/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import {
  BasicPlatform,
  Chart,
  LinearScale,
  LogarithmicScale,
  PointElement,
  ScatterController,
} from "chart.js";

import { ChartViewport } from "./ChartViewport";

Chart.register(LinearScale, LogarithmicScale, PointElement, ScatterController);

describe("ChartViewport", () => {
  let chart: Chart<"scatter">;
  let viewport: ChartViewport;

  beforeEach(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 200;
    chart = new Chart(canvas, {
      type: "scatter",
      // A worker chart uses BasicPlatform and receives gestures over RPC.
      platform: BasicPlatform,
      data: { datasets: [] },
      options: {
        scales: {
          x: { min: 0, max: 100 },
          y: { min: 0, max: 100 },
          y2: { type: "logarithmic", min: 1, max: 1000, position: "right" },
        },
        plugins: {
          zoom: { zoom: { enabled: true, mode: "x" }, pan: { enabled: true, mode: "xy" } },
        },
      },
    });
    viewport = new ChartViewport(chart, { axisUnderCursor: true });
  });

  afterEach(() => {
    chart.destroy();
  });

  /** Show the gestures since the last call, as the chart workers do */
  const show = () => {
    if (viewport.apply()) {
      chart.update("none");
    }
  };

  it("zooms the hovered axis without changing the configured wheel mode", () => {
    const { x, y, y2 } = chart.scales;
    const rect = { left: 30, top: 40 };
    viewport.wheel({
      clientX: (y2!.left + y2!.right) / 2 + rect.left,
      clientY: (y2!.top + y2!.bottom) / 2 + rect.top,
      deltaY: -100,
      boundingClientRect: rect,
      zoomMode: "xy",
    });
    show();

    expect(y2!.min).toBeGreaterThan(1);
    expect(y2!.max).toBeLessThan(1000);
    expect([x!.min, x!.max, y!.min, y!.max]).toEqual([0, 100, 0, 100]);

    viewport.wheel({
      clientX: x!.getPixelForValue(25) + rect.left,
      clientY: y!.getPixelForValue(50) + rect.top,
      deltaY: -100,
      boundingClientRect: rect,
    });
    show();

    expect(x!.min).toBeCloseTo(2.5);
    expect(x!.max).toBeCloseTo(92.5);
    expect([y!.min, y!.max]).toEqual([0, 100]);
  });

  it("applies only the incremental pan distance and stops after pan end", () => {
    const { x, y } = chart.scales;
    const distance = x!.width / 10;
    viewport.panstart({ deltaX: distance, deltaY: 0 });
    viewport.panmove({ deltaX: 2 * distance, deltaY: 0 });
    viewport.panend();
    viewport.panmove({ deltaX: 3 * distance, deltaY: 0 });
    show();

    expect(x!.min).toBeCloseTo(-20);
    expect(x!.max).toBeCloseTo(80);
    expect([y!.min, y!.max]).toEqual([0, 100]);
  });

  it("scrolls the view along both pan axes", () => {
    const { x, y } = chart.scales;
    viewport.scroll({ deltaX: x!.width / 10, deltaY: -y!.height / 10 });
    show();

    expect(x!.min).toBeCloseTo(10);
    expect(x!.max).toBeCloseTo(110);
    expect(y!.min).toBeCloseTo(10);
    expect(y!.max).toBeCloseTo(110);
  });

  it("zooms by a pinch's span around the pinch point instead of one wheel step", () => {
    const { x, y } = chart.scales;
    const rect = { left: 0, top: 0 };
    // Fingers spread to twice their distance at the middle of the x axis: half the span
    viewport.wheel({
      clientX: (x!.left + x!.right) / 2,
      clientY: (y!.top + y!.bottom) / 2,
      deltaY: -1,
      span: 0.5,
      boundingClientRect: rect,
    });
    show();

    expect(x!.min).toBeCloseTo(25);
    expect(x!.max).toBeCloseTo(75);
    // The plot's x zoom mode leaves y alone
    expect([y!.min, y!.max]).toEqual([0, 100]);
  });

  it("shows gestures that piled up as if each had been shown on its own", () => {
    const { x, y, y2 } = chart.scales;
    const rect = { left: 0, top: 0 };
    const gestures = [
      () => {
        viewport.panstart({ deltaX: 12, deltaY: 4 });
      },
      () => {
        viewport.panmove({ deltaX: 40, deltaY: 9 });
      },
      () => {
        viewport.panend();
      },
      () => {
        viewport.scroll({ deltaX: -8, deltaY: 5 });
      },
      () => {
        viewport.wheel({
          clientX: 100,
          clientY: 60,
          deltaY: -1,
          span: 0.6,
          boundingClientRect: rect,
          zoomMode: "xy",
        });
      },
      () => {
        viewport.scroll({ deltaX: 20, deltaY: 0 });
      },
      () => {
        viewport.wheel({ clientX: 250, clientY: 90, deltaY: 1, boundingClientRect: rect });
      },
    ];
    const bounds = () => [x!, y!, y2!].flatMap(({ min, max }) => [min, max]);
    // The y labels change width while panning, which moves the plot area a little; that is not
    // what this test is about
    for (const id of ["x", "y", "y2"]) {
      chart.options.scales![id]!.ticks!.display = false;
    }
    chart.update("none");
    const start = bounds();

    for (const gesture of gestures) {
      gesture();
      show();
    }
    const oneByOne = bounds();

    [chart.options.scales!.x!, chart.options.scales!.y!, chart.options.scales!.y2!].forEach(
      (options, i) => {
        options.min = start[2 * i];
        options.max = start[2 * i + 1];
      },
    );
    chart.update("none");
    expect(bounds()).toEqual(start);

    const update = vi.spyOn(chart, "update");
    for (const gesture of gestures) {
      gesture();
    }
    show();

    expect(update).toHaveBeenCalledTimes(1);
    bounds().forEach((value, i) => {
      expect(value).toBeCloseTo(oneByOne[i]!, 6);
    });
    expect(viewport.apply()).toBe(false);
  });
});
