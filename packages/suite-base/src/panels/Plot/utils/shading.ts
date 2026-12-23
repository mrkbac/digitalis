// SPDX-License-Identifier: MPL-2.0

import type { Chart, Plugin } from "chart.js";

import { Immutable } from "@digitalis/suite";
import { Bounds1D } from "@digitalis/suite-base/types/Bounds";
import { parseColor, toHex8 } from "@digitalis/suite-base/util/parseColor";
import { getLineColor, lineColors } from "@digitalis/suite-base/util/plotColors";

import { ShadeSpan } from "../types";

const SHADE_ALPHA = 0.25;
const LABEL_PADDING = 4;

type ShadeRows = {
  x: Float64Array;
  y: Float64Array;
  length: number;
  /** Rows before this one are preloaded, later ones live. Nothing is known about the time between. */
  fullLength: number;
  /** The last sample holds until here */
  endX: number;
};

/**
 * Spans of the visible x range to shade, each sample holding until the next. With a `color`, spans
 * are where the value isn't 0 (false); without one every value is shaded in its own color. Spans
 * too narrow to see are merged, so there are at most a few per pixel.
 */
export function buildShadeSpans(
  { x, y, length, fullLength, endX }: ShadeRows,
  view: Immutable<Bounds1D>,
  widthPx: number,
  color: string | undefined,
): ShadeSpan[] {
  const minWidth = (view.max - view.min) / Math.max(widthPx, 1);
  const fill = color != undefined ? toHex8(parseColor(color).alpha(SHADE_ALPHA)) : undefined;
  const spans: ShadeSpan[] = [];
  let lastValue = Number.NaN;

  const addSpan = (start: number, end: number, value: number) => {
    const previous = spans.at(-1);
    if (
      previous &&
      (value === lastValue ? start - previous.end : end - previous.start) < minWidth
    ) {
      previous.end = Math.max(previous.end, end);
      return;
    }
    lastValue = value;
    spans.push({
      start,
      end,
      color: fill ?? valueColor(value),
      ...(fill == undefined && { label: String(value) }),
    });
  };

  for (let i = 0; i < length; ) {
    const value = shadeValue(y[i]!, color);
    // The run of the same value from here, up to the live rows
    const runLimit = i < fullLength ? fullLength : length;
    let next = i + 1;
    while (next < runLimit && shadeValue(y[next]!, color) === value) {
      next += 1;
    }
    const start = x[i]!;
    const end =
      next === length ? Math.max(endX, x[next - 1]!) : x[next === runLimit ? next - 1 : next]!;
    if (value != undefined && end >= view.min && start <= view.max) {
      addSpan(start, end, value);
    }
    i = next;
  }
  return spans;
}

/** What a sample shades as, or undefined for nothing: gaps, and 0 (false) for conditions */
function shadeValue(y: number, color: string | undefined): number | undefined {
  if (Number.isNaN(y)) {
    return undefined;
  }
  return color == undefined ? y : y !== 0 ? 1 : undefined;
}

function valueColor(value: number): string {
  const count = lineColors.length;
  const index = ((Math.trunc(value) % count) + count) % count;
  return toHex8(parseColor(getLineColor(undefined, index)).alpha(SHADE_ALPHA));
}

/** Draws the spans of shading series behind the lines, over the full height of the plot. */
export function createShadingPlugin(labelColor: string, font: string): Plugin {
  return {
    id: "shading",
    beforeDatasetsDraw(chart: Chart) {
      const xScale = chart.scales.x;
      if (!xScale) {
        return;
      }
      const { ctx, chartArea } = chart;
      const { left, right, top, bottom, height } = chartArea;
      ctx.save();
      ctx.font = font;
      // The floating legend covers the top
      ctx.textBaseline = "bottom";
      const datasets = chart.data.datasets as { shadeSpans?: ShadeSpan[] }[];
      for (const dataset of datasets) {
        for (const span of dataset.shadeSpans ?? []) {
          const from = Math.max(xScale.getPixelForValue(span.start), left);
          const to = Math.min(xScale.getPixelForValue(span.end), right);
          if (to < left || from > right) {
            continue;
          }
          ctx.fillStyle = span.color;
          ctx.fillRect(from, top, Math.max(to - from, 1), height);
          if (
            span.label != undefined &&
            ctx.measureText(span.label).width + 2 * LABEL_PADDING <= to - from
          ) {
            ctx.fillStyle = labelColor;
            ctx.fillText(span.label, from + LABEL_PADDING, bottom - LABEL_PADDING);
          }
        }
      }
      ctx.restore();
    },
  };
}
