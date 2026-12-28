/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import {
  Chart,
  type ChartOptions,
  LinearScale,
  LineElement,
  PointElement,
  ScatterController,
} from "chart.js";
import AnnotationPlugin from "chartjs-plugin-annotation";

import { ChartRenderer } from "@digitalis/suite-base/panels/Plot/ChartRenderer";
import type { ChartScales, Dataset } from "@digitalis/suite-base/panels/Plot/types";

import { applyStateStyle } from "./chartStyle";

Chart.register(LineElement, PointElement, ScatterController, LinearScale, AnnotationPlugin);

const ROW = { borderWidth: 10, showLine: true, pointRadius: 0 };

class TestRenderer extends ChartRenderer {
  public getChart() {
    return this.getChartInstance();
  }
}

function setup() {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 100;
  const renderer = new TestRenderer({
    canvas: canvas as unknown as OffscreenCanvas,
    devicePixelRatio: 1,
    gridColor: "#111111",
    tickColor: "#222222",
    titleColor: "#333333",
    style: "states",
  });
  renderer.update({
    type: "update",
    xBounds: { min: 0, max: 10 },
    yBounds: { min: -11.25, max: -3 },
  });
  return renderer;
}

function toPixel({ x, y }: ChartScales, point: { x: number; y: number }) {
  return {
    x: x!.left + ((point.x - x!.min) / (x!.max - x!.min)) * (x!.right - x!.left),
    y: y!.bottom - ((point.y - y!.min) / (y!.max - y!.min)) * (y!.bottom - y!.top),
  };
}

const createRow = (): Dataset[] => [
  {
    ...ROW,
    data: [
      { x: 1, y: -9, label: "idle", labelColor: "#aa0000", value: "idle" },
      { x: 5, y: -9, label: "driving", labelColor: "#00aa00", value: "driving" },
    ],
  },
];

describe("applyStateStyle", () => {
  it("finds the state the cursor is in, not the nearest change", () => {
    const renderer = setup();
    const scales = renderer.updateDatasets(createRow());

    const at = (x: number) =>
      renderer.getElementsAtPixel(toPixel(scales, { x, y: -9 })).map(({ data }) => data.value);

    expect(at(0.5)).toEqual([]);
    expect(at(4.5)).toEqual(["idle"]);
    expect(at(5.5)).toEqual(["driving"]);
  });

  it("colors each stretch of the line by the state it starts with", () => {
    const renderer = setup();
    renderer.updateDatasets(createRow());

    const line = renderer.getChart().getDatasetMeta(0).dataset as unknown as {
      segments: { style?: { borderColor: string } }[];
    };
    expect(line.segments.map(({ style }) => style?.borderColor)).toEqual(["#aa0000"]);
  });

  it("labels a state in its text color, and only where there is a label", () => {
    const options: ChartOptions<"scatter"> = {};
    applyStateStyle(options);
    const { formatter, color } = options.plugins!.datalabels as {
      formatter: (datum: unknown) => unknown;
      color: (context: unknown) => unknown;
    };
    const colorOf = (datum: object) => color({ dataset: { data: [datum] }, dataIndex: 0 });

    expect(formatter({ x: 1, y: 0, label: "idle" })).toBe("idle");
    expect(formatter({ x: 1, y: 0 })).toBeNull();
    expect(colorOf({ labelColor: "#aa0000", labelTextColor: "#ffffff" })).toBe("#ffffff");
    expect(colorOf({ labelColor: "#aa0000" })).toBe("#aa0000");
  });

  it("keeps the plot area in place between new bounds and new datasets", () => {
    const renderer = setup();
    const edges = ({ x, y }: ChartScales) => [x!.left, x!.right, y!.top, y!.bottom];
    const afterDatasets = edges(renderer.updateDatasets(createRow()));

    renderer.update({ type: "update", xAxisLabel: "" });
    expect(edges(renderer.getScales())).toEqual(afterDatasets);

    expect(edges(renderer.updateDatasets(createRow()))).toEqual(afterDatasets);
  });

  it("zooms and drags along time only, also with the mouse beside the rows", () => {
    const renderer = setup();
    const boundingClientRect = { left: 0, top: 0 };
    const moved = renderer.update({
      type: "update",
      interactionEvents: [
        { type: "wheel", deltaY: -100, clientX: 200, clientY: 50, boundingClientRect },
        { type: "wheel", deltaY: -100, clientX: 0, clientY: 50, boundingClientRect },
        { type: "panstart", deltaX: 10, deltaY: 30 },
      ],
    });
    expect(moved?.isMoved).toBe(true);

    const { x, y } = renderer.getScales();
    expect(x!.max - x!.min).toBeCloseTo(8.1);
    expect([y!.min, y!.max]).toEqual([-11.25, -3]);

    // A drag straight up doesn't count as moving the view
    const interactionEvents = [{ type: "panmove" as const, deltaX: 10, deltaY: 90 }];
    expect(renderer.update({ type: "update", interactionEvents })?.isMoved).toBeUndefined();
  });

  it("gives the edge labels of the time axis a constant width", () => {
    const renderer = setup();
    renderer.update({ type: "update", xBounds: { min: 1.23456, max: 9 } });

    const labels = renderer.getChart().scales.x!.ticks.map(({ label }) => label);
    expect(labels[0]).toBe("1.23");
    expect(labels.at(-1)).toBe("9.00");
    expect(labels).toContain("5");
  });

  it("draws the measure marks it is given", () => {
    const renderer = setup();
    const annotations = [{ type: "line" as const, scaleID: "x", value: 3 }];
    renderer.update({ type: "update", annotations });

    expect(renderer.getChart().options.plugins?.annotation?.annotations).toMatchObject(annotations);
  });
});
