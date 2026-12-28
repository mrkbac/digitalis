// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  Chart,
  ChartArea,
  Scale as ChartScale,
  FontSpec,
  LinearScaleOptions,
  Ticks,
} from "chart.js";
import { toFont } from "chart.js/helpers";
import { AnnotationOptions } from "chartjs-plugin-annotation";
import DatalabelPlugin from "chartjs-plugin-datalabels";

import { unwrap } from "@digitalis/den/monads";
import { Immutable } from "@digitalis/suite";
import { ChartViewport } from "@digitalis/suite-base/components/Chart/worker/ChartViewport";
import { DEFAULT_ANNOTATION } from "@digitalis/suite-base/panels/Plot/constants";
import {
  formatLinearTick,
  getChartOptions,
  tickStep,
} from "@digitalis/suite-base/panels/Plot/utils/getChartOptions";
import {
  type PackedDataset,
  unpackDataset,
} from "@digitalis/suite-base/panels/Plot/utils/packedDataset";
import { createShadingPlugin } from "@digitalis/suite-base/panels/Plot/utils/shading";
import { buildThresholdFills } from "@digitalis/suite-base/panels/Plot/utils/thresholdFill";
import { applyStateStyle } from "@digitalis/suite-base/panels/StateTransitions/chartStyle";
import { Bounds, Bounds1D } from "@digitalis/suite-base/types/Bounds";
import { isLight, parseColor } from "@digitalis/suite-base/util/parseColor";
// Not the package index: it pulls MUI component styles and icons, which crash in a worker
import { fontMonospace } from "@digitalis/theme/src/typography";

import {
  ChartRendererProps,
  ChartScales,
  ChartType,
  ImageLegendEntry,
  Dataset,
  Datum,
  HoverElement,
  InteractionEvent,
  PixelRect,
  ReferenceLine,
  Scale,
  UpdateAction,
  UpdatedBounds,
  YScale,
  ZoomMode,
} from "./types";

/** A sample further than this from the cursor is reported with its age in the tooltip. */
const STALE_SAMPLE_PX = 4;

/**
 * Longest wait for the datasets announced with `datasetsFollow` before drawing without them, so
 * the chart keeps moving when downsampling a lot of data is slow.
 */
const MAX_DRAW_DELAY_MS = 50;

const clockTimeFormat = new Intl.DateTimeFormat("en-GB", {
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
});

/** Local wall-clock time, HH:MM:SS.mmm */
export function formatClockTime(seconds: number): string {
  return clockTimeFormat.format(seconds * 1000);
}

type XPadding = { step: number; left: number; right: number };

/**
 * The x tick labels near the plot edges change width and position as a live window slides or
 * grows, and chart.js sizes the plot area to fit them, so the whole chart wobbled sideways.
 * Reserve room for half the widest label (all labels have the step's decimals, so it is stable)
 * and keep the widest padding seen while the tick step stays; a new step (a zoom, or a growing
 * window picking a coarser step) sizes it afresh.
 */
export function holdXPadding(
  held: XPadding,
  scale: Pick<ChartScale, "min" | "max" | "paddingLeft" | "paddingRight" | "ticks">,
  reserve = 0,
): void {
  const step = tickStep(scale, scale.ticks) ?? scale.max - scale.min;
  // the step of a following window differs by float rounding from frame to frame
  if (!(Math.abs(step - held.step) <= Math.abs(held.step) * 1e-9)) {
    held.step = step;
    held.left = 0;
    held.right = 0;
  }
  held.left = Math.max(held.left, scale.paddingLeft, reserve);
  held.right = Math.max(held.right, scale.paddingRight, reserve);
  scale.paddingLeft = held.left;
  scale.paddingRight = held.right;
}

/** Half the widest x tick label plus the tick padding: the most an edge label overhangs */
function halfWidestTickLabel(scale: ChartScale): number {
  const { font, padding } = (scale.options as LinearScaleOptions).ticks;
  scale.ctx.save();
  scale.ctx.font = toFont(font as FontSpec).string;
  let widest = 0;
  for (const tick of scale.ticks) {
    widest = Math.max(widest, scale.ctx.measureText(String(tick.label ?? "")).width);
  }
  scale.ctx.restore();
  return widest > 0 ? widest / 2 + padding : 0;
}

/**
 * Move chart.js's x ticks so they sit a whole number of tick steps from `origin` (the current
 * time), keeping its step. Labels relative to the origin then read -30, -25 … 0 instead of
 * -29.63, -24.63 …, and the ticks scroll with the data.
 */
export function alignTicksTo(
  ticks: readonly { value: number }[],
  min: number,
  max: number,
  origin: number,
): { value: number }[] {
  // chart.js adds the axis min/max as ticks, or moves the nearest tick onto them, so only the
  // gaps between inner ticks are its step
  const step = ticks.length >= 4 ? ticks[2]!.value - ticks[1]!.value : 0;
  if (!(step > 0) || !Number.isFinite(origin)) {
    return [...ticks];
  }
  const aligned = [];
  for (let k = Math.ceil((min - origin) / step); origin + k * step <= max; k++) {
    aligned.push({ value: origin + k * step });
  }
  return aligned;
}

export class ChartRenderer {
  #chartInstance: ChartType;
  #viewport: ChartViewport;
  readonly #titleColor: string;
  #absoluteStartSec?: number;
  #xPadding: XPadding = { step: Number.NaN, left: 0, right: 0 };
  #relativeToNow = false;
  #nowSec?: number;
  #equalAxes = false;
  /** Series datasets by config index; the chart's datasets also hold threshold fills after them */
  #seriesDatasets: Dataset[] = [];
  #referenceLines: Immutable<ReferenceLine[]> = [];
  /** Threshold fill datasets at the end of the chart's datasets */
  #fillCount = 0;
  #holdYRange = false;
  /** Widest data range per y axis since the last reset, while holding the y range */
  #heldYRange: Partial<Record<"y" | "y2", Bounds1D>> = {};
  /** Widest width per y axis since its settings last changed */
  #heldYWidth: Partial<Record<"y" | "y2", number>> = {};
  /** Whether chart.js updates only lay out the chart */
  #holdDraw = false;
  /** Set while a layout waits to be drawn */
  #drawTimer?: ReturnType<typeof setTimeout>;

  public constructor(args: ChartRendererProps) {
    this.#titleColor = args.titleColor;

    const chartOptions = getChartOptions({
      devicePixelRatio: args.devicePixelRatio,
      gridColor: args.gridColor,
      tickColor: args.tickColor,
      titleColor: args.titleColor,
    });

    const getNowSec = () => (this.#relativeToNow ? this.#nowSec : undefined);
    const xTicks = chartOptions.scales?.x?.ticks;
    if (xTicks) {
      const getStartSec = () => this.#absoluteStartSec;
      xTicks.callback = function (this: ChartScale, value, index, ticks) {
        const startSec = getStartSec();
        const nowSec = getNowSec();
        if (typeof value === "number" && startSec != undefined) {
          return formatClockTime(startSec + value);
        }
        if (typeof value === "number" && nowSec != undefined) {
          const rel = value - nowSec;
          // the tick at the current time differs from it by float rounding: show "0", not "-0"
          const step = ticks.length > 1 ? Math.abs(ticks[1]!.value - ticks[0]!.value) : 1;
          return Ticks.formatters.numeric.call(
            this,
            Math.abs(rel) < step * 1e-6 ? 0 : rel,
            index,
            ticks,
          );
        }
        return formatLinearTick.call(this, value, index, ticks);
      };
    }

    const xScaleOptions = chartOptions.scales?.x;
    if (xScaleOptions) {
      xScaleOptions.afterBuildTicks = (scale) => {
        const nowSec = getNowSec();
        if (nowSec != undefined) {
          scale.ticks = alignTicksTo(scale.ticks, scale.min, scale.max, nowSec);
        }
      };
      xScaleOptions.afterFit = (scale) => {
        holdXPadding(
          this.#xPadding,
          scale,
          (scale.options as LinearScaleOptions).ticks.display ? halfWidestTickLabel(scale) : 0,
        );
      };
    }

    // An automatic y range follows the data in view, so on a live window its labels change width
    // ("0.1", "-0.1", "-0.80") and chart.js resized the y-axis, moving the plot sideways. Keep the
    // widest y-axis until the y-axis settings change or the held y range resets (a seek).
    for (const scaleId of ["y", "y2"] as const) {
      const yScaleOptions = chartOptions.scales?.[scaleId];
      if (yScaleOptions) {
        yScaleOptions.afterFit = (scale) => {
          const width = Math.max(this.#heldYWidth[scaleId] ?? 0, scale.width);
          this.#heldYWidth[scaleId] = width;
          scale.width = width;
        };
      }
    }

    const isStates = args.style === "states";
    if (isStates) {
      applyStateStyle(chartOptions);
    }

    // ChartJS supports offscreen canvas however the type definitions do not so we need to cast and
    // fool the constructor.
    //
    // https://www.chartjs.org/docs/latest/general/performance.html#parallel-rendering-with-web-workers-chromium-only
    const canvas = args.canvas as unknown as HTMLCanvasElement;
    this.#chartInstance = new Chart<"scatter", Datum[]>(canvas, {
      type: "scatter",
      data: {
        datasets: [],
      },
      options: chartOptions,
      plugins: [
        ...(isStates ? [DatalabelPlugin] : []),
        createShadingPlugin(args.titleColor, `10px ${fontMonospace}`),
        {
          id: "holdDraw",
          // The points are placed when the chart is drawn, with the new datasets
          beforeDatasetsUpdate: () => !this.#holdDraw,
          beforeRender: () => !this.#holdDraw,
        },
      ],
    });
    this.#viewport = new ChartViewport(this.#chartInstance, { axisUnderCursor: !isStates });
  }

  public update(action: Immutable<UpdateAction>): UpdatedBounds | undefined {
    let isMoved = false;
    if (action.size) {
      this.#chartInstance.canvas.width = action.size.width;
      this.#chartInstance.canvas.height = action.size.height;
      this.#chartInstance.resize();
    }

    this.#applyBounds("y", action.yBounds);
    this.#applyBounds("y2", action.y2Bounds);
    this.#applyBounds(
      "x",
      action.snapXBounds === true ? this.#snapToPixels(action.xBounds) : action.xBounds,
    );

    if (action.y2Axis) {
      const y2 = this.#chartInstance.options.scales?.y2;
      if (y2) {
        const { display, showLabels, label, showGrid } = action.y2Axis;
        y2.display = display;
        if (y2.ticks) {
          y2.ticks.display = showLabels;
        }
        if (y2.grid) {
          y2.grid.display = showGrid;
        }
        y2.title = { display: label.length > 0, text: label, color: this.#titleColor };
      }
    }

    for (const [scaleId, log] of [
      ["y", action.yLogScale],
      ["y2", action.y2LogScale],
    ] as const) {
      if (log == undefined) {
        continue;
      }
      const scaleOption = this.#chartInstance.options.scales?.[scaleId];
      if (scaleOption) {
        scaleOption.type = log ? "logarithmic" : "linear";
      }
    }

    if (action.showXAxisGrid != undefined) {
      const grid = this.#chartInstance.options.scales?.x?.grid;
      if (grid) {
        grid.display = action.showXAxisGrid;
      }
    }

    if (action.showYAxisGrid != undefined) {
      const grid = this.#chartInstance.options.scales?.y?.grid;
      if (grid) {
        grid.display = action.showYAxisGrid;
      }
    }

    if (action.xTickFormat) {
      this.#absoluteStartSec = action.xTickFormat.absoluteStartSec;
      this.#relativeToNow = action.xTickFormat.relativeToNow ?? false;
      // labels change length with the format: size the padding afresh. xTickFormat is sent only
      // when the format changes; the current time for relative-to-now ticks comes in xNowSec.
      this.#xPadding.step = Number.NaN;
    }

    if (action.xNowSec != undefined) {
      this.#nowSec = action.xNowSec;
    }

    if (action.equalAxes != undefined) {
      this.#equalAxes = action.equalAxes;
    }

    if (
      action.showYAxisLabels != undefined ||
      action.yAxisLabel != undefined ||
      action.yLogScale != undefined ||
      action.y2LogScale != undefined ||
      action.y2Axis != undefined ||
      action.holdYRange != undefined ||
      action.resetHeldYRange === true
    ) {
      // y labels may change width: size the y axes afresh
      this.#heldYWidth = {};
    }

    if (action.holdYRange != undefined || action.resetHeldYRange === true) {
      this.#holdYRange = action.holdYRange ?? this.#holdYRange;
      this.#heldYRange = {};
      // Fit the current data again; held ranges build back up from the next datasets
      this.#applyHeldYRange();
    }

    if (action.showYAxisLabels != undefined) {
      const ticksOptions = this.#chartInstance.options.scales?.y?.ticks;
      if (ticksOptions) {
        ticksOptions.display = action.showYAxisLabels;
      }
    }

    if (action.showXAxisLabels != undefined) {
      const ticksOptions = this.#chartInstance.options.scales?.x?.ticks;
      if (ticksOptions && ticksOptions.display !== action.showXAxisLabels) {
        ticksOptions.display = action.showXAxisLabels;
        // hidden labels need no padding: size it afresh
        this.#xPadding.step = Number.NaN;
      }
    }

    if (action.yAxisLabel != undefined) {
      const yScale = this.#chartInstance.options.scales?.y;
      if (yScale) {
        yScale.title = {
          display: action.yAxisLabel.length > 0,
          text: action.yAxisLabel,
          color: this.#titleColor,
        };
      }
    }

    if (action.xAxisLabel != undefined) {
      const xScale = this.#chartInstance.options.scales?.x;
      if (xScale) {
        xScale.title = {
          display: action.xAxisLabel.length > 0,
          text: action.xAxisLabel,
          color: this.#titleColor,
        };
      }
    }

    if (action.interactionEvents) {
      for (const event of action.interactionEvents) {
        this.#applyInteractionEvent(event);
      }
      isMoved = this.#viewport.apply();
    }

    if (action.zoomMode) {
      unwrap(this.#chartInstance.options.plugins?.zoom?.zoom).mode = action.zoomMode;
    }

    if (action.annotations) {
      const annotation = this.#chartInstance.options.plugins?.annotation;
      if (annotation) {
        annotation.annotations = action.annotations as AnnotationOptions[];
      }
    }

    if (action.referenceLines) {
      const annotation = this.#chartInstance.options.plugins?.annotation;
      if (!annotation) {
        return;
      }

      const newAnnotations: AnnotationOptions[] = action.referenceLines.map((config) => {
        const vertical = config.scaleID === "x";
        return {
          ...DEFAULT_ANNOTATION,
          scaleID: config.scaleID ?? "y",
          borderColor: config.color,
          ...(config.width != undefined && { borderWidth: config.width }),
          ...(config.dashed === false && { borderDash: [] }),
          value: config.value,
          label: config.label
            ? {
                display: true,
                content: config.label,
                position: vertical ? "start" : "end",
                backgroundColor: config.color,
                color: isLight(parseColor(config.color)) ? "#000" : "#fff",
                font: { family: fontMonospace, size: 10 },
                padding: 3,
              }
            : undefined,
        };
      });

      annotation.annotations = newAnnotations;
      // Fills only change with shaded lines; config updates arrive often
      const hadShade = this.#referenceLines.some((line) => line.shade != undefined);
      this.#referenceLines = action.referenceLines;
      if (hadShade || action.referenceLines.some((line) => line.shade != undefined)) {
        this.#setDatasets();
      }
    }

    // Resizing cleared the canvas, so that can't wait
    if (action.datasetsFollow === true && action.size == undefined) {
      this.#holdDraw = true;
      this.#render();
      this.#holdDraw = false;
      this.#drawTimer ??= setTimeout(() => {
        this.#drawPending();
      }, MAX_DRAW_DELAY_MS);
    } else {
      this.#render();
      this.#clearDrawTimer();
    }
    const bounds = this.#getBounds();
    return isMoved && bounds ? { ...bounds, isMoved } : bounds;
  }

  #clearDrawTimer(): void {
    clearTimeout(this.#drawTimer);
    this.#drawTimer = undefined;
  }

  /** Draw a layout that still waits for its datasets */
  #drawPending(): void {
    if (this.#drawTimer != undefined) {
      this.#clearDrawTimer();
      this.#render();
    }
  }

  /**
   * Zoom to a canvas-pixel rectangle (box zoom). Every scale in `mode` gets the rectangle's range,
   * so a secondary y-axis zooms along with the primary one.
   */
  public zoomToRect(rect: PixelRect, mode: ZoomMode): Bounds | undefined {
    for (const scale of Object.values(this.#chartInstance.scales)) {
      const horizontal = scale.isHorizontal();
      if ((horizontal && mode === "y") || (!horizontal && mode === "x")) {
        continue;
      }
      const options = this.#chartInstance.options.scales?.[scale.id];
      if (!options) {
        continue;
      }
      const a = scale.getValueForPixel(horizontal ? rect.left : rect.bottom);
      const b = scale.getValueForPixel(horizontal ? rect.right : rect.top);
      if (a == undefined || b == undefined || a === b) {
        continue;
      }
      options.min = Math.min(a, b);
      options.max = Math.max(a, b);
    }
    this.#render();
    return this.#getBounds();
  }

  /**
   * Shift x bounds onto a grid of whole device pixels. A window that follows playback otherwise
   * moves by a fraction of a pixel per frame, and antialiasing then draws every narrow peak a bit
   * differently each frame. On the grid the picture just slides.
   */
  #snapToPixels(
    bounds: Immutable<Partial<Bounds1D>> | undefined,
  ): Immutable<Partial<Bounds1D>> | undefined {
    const chart = this.#chartInstance;
    // laid out on the first render, which may still be ahead
    const area = chart.chartArea as ChartArea | undefined;
    const pixels = (area?.width ?? 0) * chart.currentDevicePixelRatio;
    if (bounds?.min == undefined || bounds.max == undefined || !(pixels > 0)) {
      return bounds;
    }
    const step = (bounds.max - bounds.min) / pixels;
    const shift = bounds.max - Math.floor(bounds.max / step) * step;
    return { min: bounds.min - shift, max: bounds.max - shift };
  }

  #applyBounds(scaleId: "x" | "y" | "y2", bounds: Immutable<Partial<Bounds1D>> | undefined): void {
    if (!bounds) {
      return;
    }
    const scaleOption = this.#chartInstance.options.scales?.[scaleId];
    if (!scaleOption) {
      return;
    }
    if (scaleOption.min !== bounds.min) {
      scaleOption.min = bounds.min;
    }
    if (scaleOption.max !== bounds.max) {
      scaleOption.max = bounds.max;
    }
  }

  /**
   * Update the chart. With equal axes, a second pass widens the axis with fewer units per pixel so
   * both axes share one scale. The fitted bounds are not kept in the options, so the next update
   * still fits the data.
   */
  #render(): void {
    // NOTE: "none" disables animations - this is important for chart performance because we update
    // the entire data set which does not preserve history for the chart animations
    this.#chartInstance.update("none");
    // 1:1 scaling is linear, so a log y axis keeps its own fit
    if (!this.#equalAxes || this.#chartInstance.scales.y?.type === "logarithmic") {
      return;
    }

    const { x, y } = this.#chartInstance.scales;
    const xOptions = this.#chartInstance.options.scales?.x;
    const yOptions = this.#chartInstance.options.scales?.y;
    if (!x || !y || !xOptions || !yOptions || x.width <= 0 || y.height <= 0) {
      return;
    }
    const xPerPx = (x.max - x.min) / x.width;
    const yPerPx = (y.max - y.min) / y.height;
    const perPx = Math.max(xPerPx, yPerPx);
    if (!(perPx > 0) || !Number.isFinite(perPx) || Math.abs(xPerPx - yPerPx) <= perPx * 1e-6) {
      return;
    }

    const saved = {
      xMin: xOptions.min,
      xMax: xOptions.max,
      yMin: yOptions.min,
      yMax: yOptions.max,
    };
    const xCenter = (x.min + x.max) / 2;
    const yCenter = (y.min + y.max) / 2;
    xOptions.min = xCenter - (perPx * x.width) / 2;
    xOptions.max = xCenter + (perPx * x.width) / 2;
    yOptions.min = yCenter - (perPx * y.height) / 2;
    yOptions.max = yCenter + (perPx * y.height) / 2;
    this.#chartInstance.update("none");

    // chart.js rebuilds the scale option objects on update, so restore through fresh references.
    const scales = this.#chartInstance.options.scales;
    if (scales?.x && scales.y) {
      scales.x.min = saved.xMin;
      scales.x.max = saved.xMax;
      scales.y.min = saved.yMin;
      scales.y.max = saved.yMax;
    }
  }

  #getBounds(): Bounds | undefined {
    // fill our rpc scales - we only support x and y scales for now
    const xScale = this.#chartInstance.scales.x;
    const yScale = this.#chartInstance.scales.y;

    if (!xScale || !yScale) {
      return undefined;
    }

    return {
      x: {
        min: xScale.min,
        max: xScale.max,
      },
      y: {
        min: yScale.min,
        max: yScale.max,
      },
    };
  }

  /**
   * For each dataset, the last sample at or before the hovered x. Samples away from the cursor get
   * `ageSec` so the tooltip can show sparse series ("0.4s ago") instead of dropping them.
   */
  public getLatestElementsAtPixel(pixel: { x: number; y: number }): HoverElement[] {
    const xScale = this.#chartInstance.scales.x;
    const xValue = xScale?.getValueForPixel(pixel.x);
    if (!xScale || xValue == undefined) {
      return [];
    }

    const out: HoverElement[] = [];
    const datasets = this.#chartInstance.data.datasets;
    // Runs on every mouse move: index up to the series instead of slicing off the threshold fills
    const seriesCount = datasets.length - this.#fillCount;
    for (let configIndex = 0; configIndex < seriesCount; ++configIndex) {
      const data = datasets[configIndex]?.data ?? [];
      // Linear scan: the visible data is downsampled to at most MAX_POINTS per series. NaN entries
      // are line breaks, so they are skipped.
      for (let i = data.length - 1; i >= 0; --i) {
        const datum = data[i];
        if (datum == undefined || !(datum.x <= xValue) || Number.isNaN(datum.y)) {
          continue;
        }
        const stale = pixel.x - xScale.getPixelForValue(datum.x) > STALE_SAMPLE_PX;
        out.push({ data: datum, configIndex, ageSec: stale ? xValue - datum.x : undefined });
        break;
      }
    }
    return out;
  }

  public getElementsAtPixel(pixel: { x: number; y: number }): HoverElement[] {
    const x = pixel.x;
    const y = pixel.y;

    const ev = {
      native: true,
      x,
      y,
    };

    // ev is cast to any because the typings for getElementsAtEventForMode are wrong
    // ev is specified as a dom Event - but the implementation does not require it for the basic platform
    const elements = this.#chartInstance.getElementsAtEventForMode(
      ev as unknown as Event,
      this.#chartInstance.options.interaction?.mode ?? "intersect",
      this.#chartInstance.options.interaction ?? {},
      false,
    );

    const out: HoverElement[] = [];

    // sort elements by proximity to the cursor so the closer items are earlier in the list
    elements.sort((a, b) => {
      const dxA = pixel.x - a.element.x;
      const dyA = pixel.y - a.element.y;
      const dxB = pixel.x - b.element.x;
      const dyB = pixel.y - b.element.y;
      const distSquaredA = dxA * dxA + dyA * dyA;
      const distSquaredB = dxB * dxB + dyB * dyB;
      return distSquaredA - distSquaredB;
    });

    for (const element of elements) {
      if (element.datasetIndex >= this.#chartInstance.data.datasets.length - this.#fillCount) {
        continue; // threshold fill
      }
      const data = this.#chartInstance.data.datasets[element.datasetIndex]?.data[element.index];
      if (data == undefined || typeof data === "number") {
        continue;
      }

      out.push({
        data,
        configIndex: element.datasetIndex,
      });
    }

    return out;
  }

  public updateDatasets(datasets: (Dataset | PackedDataset)[]): ChartScales {
    this.#seriesDatasets = datasets.map(unpackDataset);
    this.#setDatasets();
    if (this.#holdYRange) {
      this.#extendHeldYRange();
      this.#applyHeldYRange();
    }

    // While the chartjs API doesn't indicate update should be called after resize, in practice
    // we've found that performing a resize after an update sometimes results in a blank chart.
    this.#render();
    this.#clearDrawTimer();
    return this.getScales();
  }

  public getScales(): ChartScales {
    return { x: this.#getXScale(), y: this.#getYScale("y"), y2: this.#getYScale("y2") };
  }

  #setDatasets(): void {
    const fills = buildThresholdFills(this.#seriesDatasets, this.#referenceLines);
    this.#fillCount = fills.length;
    this.#chartInstance.data.datasets =
      fills.length > 0 ? [...this.#seriesDatasets, ...fills] : this.#seriesDatasets;
  }

  #extendHeldYRange(): void {
    for (const dataset of this.#seriesDatasets) {
      const scaleId = dataset.yAxisID === "y2" ? "y2" : "y";
      const log = this.#chartInstance.options.scales?.[scaleId]?.type === "logarithmic";
      let range = this.#heldYRange[scaleId];
      for (const { y } of dataset.data) {
        // NaN entries are line breaks; a log axis drops values <= 0
        if (!Number.isFinite(y) || (log && y <= 0)) {
          continue;
        }
        if (!range) {
          range = { min: y, max: y };
        } else if (y < range.min) {
          range.min = y;
        } else if (y > range.max) {
          range.max = y;
        }
      }
      this.#heldYRange[scaleId] = range;
    }
  }

  /**
   * Suggested bounds widen an auto-scaled axis to the held range but give way to data beyond it,
   * and fixed min/max options still win over them.
   */
  #applyHeldYRange(): void {
    for (const scaleId of ["y", "y2"] as const) {
      const scaleOption = this.#chartInstance.options.scales?.[scaleId];
      if (scaleOption) {
        scaleOption.suggestedMin = this.#heldYRange[scaleId]?.min;
        scaleOption.suggestedMax = this.#heldYRange[scaleId]?.max;
      }
    }
  }

  #getXScale(): Scale | undefined {
    const xScale = this.#chartInstance.scales.x;
    if (!xScale) {
      return undefined;
    }

    return {
      min: xScale.min,
      max: xScale.max,
      left: xScale.left,
      right: xScale.right,
    };
  }

  #getYScale(id: "y" | "y2"): YScale | undefined {
    const yScale = this.#chartInstance.scales[id];
    if (!yScale) {
      return undefined;
    }

    return {
      min: yScale.min,
      max: yScale.max,
      log: yScale.type === "logarithmic",
      top: yScale.top,
      bottom: yScale.bottom,
    };
  }

  #applyInteractionEvent(event: Immutable<InteractionEvent>): void {
    switch (event.type) {
      case "wheel":
        this.#viewport.wheel(event);
        break;
      case "scroll":
        this.#viewport.scroll(event);
        break;
      case "panstart":
        this.#viewport.panstart(event);
        break;
      case "panmove":
        this.#viewport.panmove(event);
        break;
      case "panend":
        this.#viewport.panend();
        break;
    }
  }

  /**
   * The chart as a PNG on an opaque background, with a legend of `legend` drawn in the top-left
   * corner of the chart area.
   */
  public async getImageBlob(backgroundColor: string, legend: ImageLegendEntry[]): Promise<Blob> {
    this.#drawPending();
    const chart = this.#chartInstance;
    const source = chart.canvas as unknown as OffscreenCanvas;
    const image = new OffscreenCanvas(source.width, source.height);
    const ctx = unwrap(image.getContext("2d"));
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, image.width, image.height);
    ctx.drawImage(source, 0, 0);

    if (legend.length > 0) {
      const dpr = chart.currentDevicePixelRatio;
      ctx.scale(dpr, dpr);
      const fontSize = 12;
      const rowHeight = fontSize + 4;
      const pad = 6;
      const swatch = 12;
      ctx.font = `${fontSize}px ${fontMonospace}`;
      ctx.textBaseline = "middle";
      const textWidth = Math.max(...legend.map((entry) => ctx.measureText(entry.label).width));
      const left = chart.chartArea.left + pad;
      const top = chart.chartArea.top + pad;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(left, top, pad * 3 + swatch + textWidth, pad * 2 + rowHeight * legend.length);
      ctx.globalAlpha = 1;
      legend.forEach((entry, i) => {
        const y = top + pad + rowHeight * i + rowHeight / 2;
        ctx.fillStyle = entry.color;
        ctx.fillRect(left + pad, y - 1.5, swatch, 3);
        ctx.fillStyle = this.#titleColor;
        ctx.fillText(entry.label, left + pad * 2 + swatch, y);
      });
    }

    return await image.convertToBlob({ type: "image/png" });
  }

  /**
   * Exposed as protected for unit testing strictly private fields.
   * Developers are encouraged to avoid using these methods in production logic.
   */
  protected getChartInstance(): ChartType {
    return this.#chartInstance;
  }
}
