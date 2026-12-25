// SPDX-License-Identifier: MPL-2.0

import type { Chart, ChartType } from "chart.js";

type AxisMode = "x" | "y" | "xy";
type AxisOptions = { enabled?: boolean; mode?: AxisMode };

type ViewportOptions = { zoom?: AxisOptions; pan?: AxisOptions };

/** Share of the span one wheel step zooms by. */
const ZOOM_SPEED = 0.1;

declare module "chart.js" {
  interface PluginOptionsByType<TType extends ChartType> {
    zoom?: ViewportOptions;
  }
}

type ViewportChart = Pick<Chart, "chartArea" | "scales"> & {
  options: { plugins?: { zoom?: ViewportOptions } };
};

export type PanInput = { deltaX: number; deltaY: number };

export type WheelInput = {
  deltaY: number;
  clientX: number;
  clientY: number;
  boundingClientRect: Pick<DOMRect, "left" | "top">;
  zoomMode?: AxisMode;
  /** Span multiplier instead of one wheel step, e.g. from a pinch; below 1 zooms in */
  span?: number;
};

function contains(
  rect: { left: number; right: number; top: number; bottom: number },
  { x, y }: { x: number; y: number },
): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** Maps a pixel of the view after the gestures to the pixel it shows of the view drawn last. */
type PixelMap = { scale: number; offset: number };

/**
 * Turn serialized gestures into Chart.js scale bounds on an OffscreenCanvas.
 *
 * Gestures only add up until `apply` is called. Drawing the chart takes longer than the time
 * between two touch events on a phone, so drawing once per event would fall further and further
 * behind the fingers.
 */
export class ChartViewport {
  #pan?: PanInput;
  /** Gestures since the last `apply`, by scale id */
  #pending = new Map<string, PixelMap>();

  readonly #chart: ViewportChart;
  readonly #axisUnderCursor: boolean;

  public constructor(chart: ViewportChart, options?: { axisUnderCursor: boolean }) {
    this.#chart = chart;
    this.#axisUnderCursor = options?.axisUnderCursor ?? false;
  }

  public wheel(event: WheelInput): void {
    const zoom = this.#chart.options.plugins?.zoom?.zoom;
    if (zoom?.enabled !== true || !Number.isFinite(event.deltaY) || event.deltaY === 0) {
      return;
    }

    const point = {
      x: event.clientX - event.boundingClientRect.left,
      y: event.clientY - event.boundingClientRect.top,
    };
    const scales = Object.values(this.#chart.scales);
    const hoveredScale =
      this.#axisUnderCursor && !contains(this.#chart.chartArea, point)
        ? scales.find((scale) => contains(scale, point))
        : undefined;
    const mode = event.zoomMode ?? zoom.mode ?? "xy";
    const span = event.span ?? 1 + Math.sign(event.deltaY) * ZOOM_SPEED;
    this.#transform(hoveredScale?.id, (axis) =>
      hoveredScale || mode.includes(axis)
        ? { scale: span, offset: point[axis] * (1 - span) }
        : undefined,
    );
  }

  /** Pan by a scroll gesture (two-finger swipe, mouse wheel); scrolling down moves the view down. */
  public scroll(event: PanInput): void {
    const pan = this.#chart.options.plugins?.zoom?.pan;
    if (pan?.enabled !== true) {
      return;
    }
    const mode = pan.mode ?? "xy";
    const delta = { x: event.deltaX, y: event.deltaY };
    this.#transform(undefined, (axis) =>
      mode.includes(axis) && Number.isFinite(delta[axis])
        ? { scale: 1, offset: delta[axis] }
        : undefined,
    );
  }

  public panstart(event: PanInput): void {
    this.#pan = { deltaX: 0, deltaY: 0 };
    this.panmove(event);
  }

  public panmove(event: PanInput): void {
    const previous = this.#pan;
    const pan = this.#chart.options.plugins?.zoom?.pan;
    if (!previous || pan?.enabled !== true) {
      return;
    }
    this.#pan = event;
    const x = event.deltaX - previous.deltaX;
    const y = event.deltaY - previous.deltaY;
    const mode = pan.mode ?? "xy";
    const delta = { x, y };
    this.#transform(undefined, (axis) =>
      mode.includes(axis) ? { scale: 1, offset: -delta[axis] } : undefined,
    );
  }

  public panend(): void {
    this.#pan = undefined;
  }

  /**
   * Set the bounds of the scales to what the gestures since the last call show. Returns whether any
   * bounds changed, in which case the chart needs an update.
   */
  public apply(): boolean {
    let changed = false;
    for (const [scaleId, { scale: factor, offset }] of this.#pending) {
      const scale = this.#chart.scales[scaleId];
      if (!scale) {
        continue;
      }
      const minPixel = scale.getPixelForValue(scale.min);
      const maxPixel = scale.getPixelForValue(scale.max);
      const nextMinPixel = minPixel * factor + offset;
      const nextMaxPixel = maxPixel * factor + offset;
      if (nextMinPixel === minPixel && nextMaxPixel === maxPixel) {
        continue;
      }
      const min = scale.getValueForPixel(nextMinPixel);
      const max = scale.getValueForPixel(nextMaxPixel);
      if (
        min != undefined &&
        max != undefined &&
        Number.isFinite(min) &&
        Number.isFinite(max) &&
        min < max
      ) {
        scale.options.min = min;
        scale.options.max = max;
        changed = true;
      }
    }
    this.#pending.clear();
    return changed;
  }

  #transform(
    selectedScaleId: string | undefined,
    getMap: (axis: "x" | "y") => PixelMap | undefined,
  ): void {
    for (const { id, axis } of Object.values(this.#chart.scales)) {
      if (
        (axis !== "x" && axis !== "y") ||
        (selectedScaleId != undefined && selectedScaleId !== id)
      ) {
        continue;
      }
      const map = getMap(axis);
      if (!map) {
        continue;
      }
      // The new gesture acts on the view the pending ones lead to
      const pending = this.#pending.get(id) ?? { scale: 1, offset: 0 };
      this.#pending.set(id, {
        scale: pending.scale * map.scale,
        offset: pending.scale * map.offset + pending.offset,
      });
    }
  }
}
