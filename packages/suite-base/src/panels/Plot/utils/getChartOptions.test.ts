// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { ChartOptions, Scale } from "chart.js";

import { fontMonospace } from "@digitalis/theme";

import { formatLinearTick, getChartOptions } from "./getChartOptions";

describe("getChartOptions", () => {
  const mockDevicePixelRatio = 2;
  const mockGridColor = "#cccccc";
  const mockTickColor = "#666666";
  const mockTitleColor = "#333333";

  it("should return correct ChartOptions for scatter chart", () => {
    const options = getChartOptions({
      devicePixelRatio: mockDevicePixelRatio,
      gridColor: mockGridColor,
      tickColor: mockTickColor,
      titleColor: mockTitleColor,
    });

    expect(options).toEqual<ChartOptions<"scatter">>({
      maintainAspectRatio: false,
      layout: { padding: { left: 4 } },
      animation: false,
      elements: { line: { tension: 0 } },
      interaction: {
        intersect: false,
        mode: "x",
      },
      devicePixelRatio: mockDevicePixelRatio,
      font: {
        family: fontMonospace,
        size: 10,
      },
      responsive: false,
      scales: {
        x: {
          type: "linear",
          display: true,
          grid: {
            color: mockGridColor,
          },
          ticks: {
            font: {
              family: fontMonospace,
              size: 10,
            },
            color: mockTickColor,
            maxRotation: 0,
          },
        },
        y: {
          type: "linear",
          display: true,
          grid: {
            color: mockGridColor,
          },
          ticks: {
            font: {
              family: fontMonospace,
              size: 10,
            },
            color: mockTickColor,
            padding: 0,
            precision: 3,
            callback: formatLinearTick,
          },
        },
        y2: {
          type: "linear",
          display: false,
          position: "right",
          grid: {
            color: mockGridColor,
            display: false,
          },
          ticks: {
            font: {
              family: fontMonospace,
              size: 10,
            },
            color: mockTickColor,
            padding: 0,
            precision: 3,
            callback: formatLinearTick,
          },
        },
      },
      plugins: {
        decimation: {
          enabled: false,
        },
        tooltip: {
          enabled: false,
        },
        zoom: {
          zoom: {
            enabled: true,
            mode: "x",
          },
          pan: {
            mode: "xy",
            enabled: true,
          },
        },
      },
    });
  });

  it("should set the correct devicePixelRatio", () => {
    const devicePixelRatio = 3;
    const options = getChartOptions({
      devicePixelRatio,
      gridColor: mockGridColor,
      tickColor: mockTickColor,
      titleColor: mockTitleColor,
    });

    expect(options.devicePixelRatio).toBe(devicePixelRatio);
  });

  it("should set the correct grid and tick colors", () => {
    const gridColor = "#ffffff";
    const tickColor = "#000000";
    const options = getChartOptions({
      devicePixelRatio: mockDevicePixelRatio,
      gridColor,
      tickColor,
      titleColor: mockTitleColor,
    });

    expect(options.scales?.x?.grid?.color).toBe(gridColor);
    expect(options.scales?.x?.ticks?.color).toBe(tickColor);
    expect(options.scales?.y?.grid?.color).toBe(gridColor);
    expect(options.scales?.y?.ticks?.color).toBe(tickColor);
  });

  it("should ensure plugins are configured correctly", () => {
    const options = getChartOptions({
      devicePixelRatio: mockDevicePixelRatio,
      gridColor: mockGridColor,
      tickColor: mockTickColor,
      titleColor: mockTitleColor,
    });

    expect(options.plugins?.decimation?.enabled).toBe(false);
    expect(options.plugins?.tooltip?.enabled).toBe(false);
    expect(options.plugins?.zoom?.zoom?.enabled).toBe(true);
    expect(options.plugins?.zoom?.pan?.enabled).toBe(true);
  });
});

describe("formatLinearTick", () => {
  // chart.js adds the axis min and max as edge ticks
  const format = (values: number[]) => {
    const scale = {
      type: "linear",
      min: values[0],
      max: values.at(-1),
      chart: { options: { locale: "en-US" } },
      options: { ticks: {} },
    };
    return values.map((value, index) =>
      formatLinearTick.call(
        scale as unknown as Scale,
        value,
        index,
        values.map((v) => ({ value: v })),
      ),
    );
  };

  it("formats off-step edge ticks with the step's decimals", () => {
    expect(format([-108.992, -100, -50, 0, 12.345])).toEqual(["-109", "-100", "-50", "0", "12"]);
    expect(format([0.123, 0.5, 1, 1.5, 1.987])).toEqual(["0.1", "0.5", "1.0", "1.5", "2.0"]);
  });

  it("does not take the step from an edge tick when one or no tick is on the step", () => {
    // A narrow live plot: 0 is the only tick on the step, 6.1 is the axis max
    expect(format([0, 6.1])).toEqual(["0", "6"]);
    // A sliding window keeps the same decimals on every frame, whatever the edges' fractions
    const frames = [
      [327.55, 328, 328.45],
      [327.6, 328, 328.5],
      [327.96, 328.86],
      [328.01, 328.91],
    ].map((ticks) => format(ticks).map((label) => label.split(".")[1]?.length ?? 0));
    expect(new Set(frames.flat())).toEqual(new Set([1]));
  });

  it("keeps tiny ranges nonzero", () => {
    expect(format([1e-25, 2e-25])).not.toContain("0");
  });
});
