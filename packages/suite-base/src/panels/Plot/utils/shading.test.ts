// SPDX-License-Identifier: MPL-2.0

import type { Chart } from "chart.js";

import { buildShadeSpans, createShadingPlugin } from "./shading";

const rows = (points: [number, number][], extra: { fullLength?: number; endX?: number } = {}) => ({
  x: Float64Array.from(points, ([x]) => x),
  y: Float64Array.from(points, ([, y]) => y),
  length: points.length,
  fullLength: points.length,
  endX: points.at(-1)![0],
  ...extra,
});
const view = { min: 0, max: 10 };
const ranges = (spans: { start: number; end: number }[]) =>
  spans.map(({ start, end }) => [start, end]);

describe("buildShadeSpans", () => {
  it("shades from each true sample to the next false one or gap", () => {
    const spans = buildShadeSpans(
      rows([
        [0, 0],
        [1, 1],
        [2, 5],
        [3, 0],
        [4, 1],
        [5, NaN],
        [6, 1],
      ]),
      view,
      100,
      "#ff0000",
    );
    expect(ranges(spans)).toEqual([
      [1, 3],
      [4, 5],
      [6, 6],
    ]);
    expect(spans[0]).toEqual({ start: 1, end: 3, color: "#ff000040" });
  });

  it("holds the last sample to the end of the data", () => {
    expect(ranges(buildShadeSpans(rows([[1, 1]], { endX: 9 }), view, 100, "red"))).toEqual([
      [1, 9],
    ]);
  });

  it("doesn't shade the time between preloaded and live samples", () => {
    const spans = buildShadeSpans(
      rows(
        [
          [1, 1],
          [2, 1],
          [7, 1],
          [8, 1],
        ],
        { fullLength: 2 },
      ),
      view,
      100,
      "red",
    );
    expect(ranges(spans)).toEqual([
      [1, 2],
      [7, 8],
    ]);
  });

  it("gives each value its own color and label", () => {
    const spans = buildShadeSpans(
      rows([
        [0, 0],
        [1, 3],
        [2, 0],
        [3, 0],
      ]),
      view,
      100,
      undefined,
    );
    expect(ranges(spans)).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    expect(spans.map(({ label }) => label)).toEqual(["0", "3", "0"]);
    expect(spans[0]!.color).toBe(spans[2]!.color);
    expect(spans[0]!.color).not.toBe(spans[1]!.color);
  });

  it("leaves out spans outside the view", () => {
    const points = rows([
      [0, 1],
      [2, 0],
      [4, 1],
      [6, 0],
      [8, 1],
    ]);
    expect(ranges(buildShadeSpans(points, { min: 3, max: 7 }, 100, "red"))).toEqual([[4, 6]]);
  });

  it("merges spans too narrow to see", () => {
    const points = Array.from({ length: 100_001 }, (_, i): [number, number] => [i / 1e4, i % 2]);
    for (const color of ["red", undefined]) {
      const spans = buildShadeSpans(rows(points), view, 100, color);
      expect(spans.length).toBeLessThanOrEqual(200);
      expect(spans[0]!.start).toBeLessThan(0.1);
      expect(spans.at(-1)!.end).toBeGreaterThan(9.9);
    }
  });
});

describe("createShadingPlugin", () => {
  it("fills spans over the plot's height, with labels where they fit", () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      measureText: () => ({ width: 10 }),
    };
    const chart = {
      ctx,
      chartArea: { left: 50, right: 150, top: 5, bottom: 205, height: 200 },
      scales: { x: { getPixelForValue: (x: number) => 50 + x * 10 } },
      data: {
        datasets: [
          {},
          {
            shadeSpans: [
              { start: -5, end: 3, color: "red", label: "1" },
              { start: 4, end: 4, color: "blue", label: "2" },
              { start: 20, end: 30, color: "green", label: "3" },
            ],
          },
        ],
      },
    } as unknown as Chart;

    createShadingPlugin("black", "10px mono").beforeDatasetsDraw!(chart, { cancelable: true }, {});

    expect(ctx.fillRect.mock.calls).toEqual([
      [50, 5, 30, 200],
      [90, 5, 1, 200],
    ]);
    expect(ctx.fillText.mock.calls).toEqual([["1", 54, 201]]);
  });
});
