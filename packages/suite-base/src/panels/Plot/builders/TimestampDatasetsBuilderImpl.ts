// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  applyStreamModifier,
  MessagePath,
  newStreamState,
  shiftStreamX,
  STREAM_MODIFIERS,
  StreamState,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import {
  MAX_POINTS,
  downsampleScatter,
  downsampleTimeseriesColumns,
} from "@digitalis/suite-base/components/TimeBasedChart/downsample";
import type { Bounds1D } from "@digitalis/suite-base/components/TimeBasedChart/types";
import { lowerBound, upperBound } from "@digitalis/suite-base/util/sortedSearch";

import { MAX_ROLLING_WINDOW } from "../constants";
import { Dataset, ShadeSpan } from "../types";
import { AnalysisColumns, computeHistogram, computeSpectrum } from "../utils/analysis";
import type { RollingFunction } from "../utils/config";
import { Datum, OriginalValue } from "../utils/datum";
import { findDropouts } from "../utils/dropouts";
import { computeSeriesStats, RangeStat } from "../utils/rangeStats";
import { SampleGroups } from "../utils/sampleGroups";
import { toValueBounds } from "../utils/seriesTransform";
import { buildShadeSpans } from "../utils/shading";
import {
  CsvDataset,
  PlotAnalysis,
  SeriesConfigKey,
  SeriesItem,
  Viewport,
} from "./IDatasetsBuilder";
import type { GetViewportDatasetsResult } from "./IDatasetsBuilder";
import { DataItem, PointColumns } from "./columns";
import { buildDatasetStyle, isDerivedSeries } from "./utils";

const EMPTY_PATHS: ReadonlySet<string> = new Set();

export type { DataItem } from "./columns";

/** Running state of the stream modifier and rolling window, so derived values extend on append. */
type DeriveState = {
  stream: StreamState;
  /** rolling window over the stream-modified values */
  ring: Float64Array;
  ringHead: number;
  ringCount: number;
  ringSum: number;
  /** mean and sum of squared differences from it over the ring, for RMS and standard deviation */
  mean: number;
  squares: number;
  /** the ring's values in ascending order, for the median */
  sorted: Float64Array;
};

type StreamModifiers = Pick<
  MessagePath,
  "modifier" | "unwrapFirst" | "modifiersAfter" | "mathAfter"
>;

type Derived = {
  key: string;
  y: Float64Array;
  /** rows [0, upTo) of y are valid; always within the full (preloaded) rows */
  upTo: number;
  state: DeriveState;
  /**
   * Derived values of current rows, extended as rows arrive: rows [fullLength, upTo) of y. Kept
   * across thinning, so modifiers like `.@delta` stay computed over every input sample.
   */
  current?: { upTo: number; state: DeriveState; groups: SampleGroups };
};

type Series = {
  config: Immutable<SeriesItem>;
  /** full (preloaded) rows first, then current rows */
  points: PointColumns;
  fullLength: number;
  derived?: Derived;
  /** Current rows keep one in `keepEvery` samples; doubles each time they are halved */
  keepEvery: number;
  /** Samples in the open group of current rows (see #appendCurrent); 0 when none is open */
  headInputs: number;
  /** Recomputing the current values lost inputs already removed by thinning. */
  currentApproximate: boolean;
};

/**
 * Budget for current (live, not preloaded) rows per series, shared by all series of a plot. The
 * old fixed cap culled each series between 37.5k and 50k rows; this stays below its average, so
 * memory and redraw cost don't grow. Past it, the series with the most current rows is thinned
 * evenly instead of dropping its oldest data.
 */
const CURRENT_ROWS_PER_SERIES = 40_000;

type ResetSeriesFullAction = {
  type: "reset-full";
  series: SeriesConfigKey;
};

type ResetSeriesCurrentAction = {
  type: "reset-current";
  series: SeriesConfigKey;
};

type UpdateSeriesCurrentAction = {
  type: "append-current";
  series: SeriesConfigKey;
  items: DataItem[];
};

type UpdateSeriesFullAction = {
  type: "append-full";
  series: SeriesConfigKey;
  items: DataItem[];
};

/** The player's start time moved by `delta` seconds; x is relative to it, so shift every row. */
type ShiftXAction = {
  type: "shift-x";
  delta: number;
};

type UpdateSeriesConfigAction = {
  type: "update-series-config";
  seriesItems: SeriesItem[];
};

export type UpdateDataAction =
  | UpdateSeriesConfigAction
  | ShiftXAction
  | ResetSeriesFullAction
  | ResetSeriesCurrentAction
  | UpdateSeriesCurrentAction
  | UpdateSeriesFullAction;

type AnalysisResult = AnalysisColumns & { valueAt: (i: number) => OriginalValue };

/** Four significant digits, without trailing zeros */
const formatNumber = (value: number): string => String(Number(value.toPrecision(4)));

const compareDatum = (a: Immutable<Datum>, b: Immutable<Datum>) => a.x - b.x;

/** Cross-message modifiers whose first datum has no previous datum to compare against. */
const NEEDS_PREVIOUS = ["derivative", "delta", "timedelta"];

function newDeriveState(windowSize: number): DeriveState {
  return {
    stream: newStreamState(),
    ring: new Float64Array(Math.max(windowSize, 0)),
    ringHead: 0,
    ringCount: 0,
    ringSum: 0,
    mean: 0,
    squares: 0,
    sorted: new Float64Array(Math.max(windowSize, 0)),
  };
}

function cloneDeriveState(state: DeriveState): DeriveState {
  return {
    ...state,
    stream: { ...state.stream },
    ring: state.ring.slice(),
    sorted: state.sorted.slice(),
  };
}

/** Median absolute deviations, as a standard deviation of normal noise, that make an outlier */
const OUTLIER_LIMIT = 3 * 1.4826;

/**
 * Add `y` to the rolling window and compute `fn` over it. The first samples use the ones there are;
 * the standard deviation needs two.
 */
function pushRolling(state: DeriveState, y: number, fn: Exclude<RollingFunction, "mean">): number {
  const { ring, sorted } = state;
  const windowSize = ring.length;
  const oldCount = state.ringCount;
  const isFull = oldCount === windowSize;
  const removed = ring[state.ringHead]!;
  ring[(state.ringHead + oldCount) % windowSize] = y;
  if (isFull) {
    state.ringHead = (state.ringHead + 1) % windowSize;
  } else {
    state.ringCount += 1;
  }
  const count = state.ringCount;

  if (fn === "outliers") {
    let kept = oldCount;
    if (isFull) {
      const at = lowerBound(sorted, 0, oldCount, removed);
      sorted.copyWithin(at, at + 1, oldCount);
      kept -= 1;
    }
    const at = lowerBound(sorted, 0, kept, y);
    sorted.copyWithin(at + 1, at, kept);
    sorted[at] = y;
    const median = medianOfSorted(sorted, count);
    const isOutlier = Math.abs(y - median) > OUTLIER_LIMIT * medianDeviation(sorted, count, median);
    return isOutlier ? median : y;
  }

  if (!isFull) {
    const delta = y - state.mean;
    state.mean += delta / count;
    state.squares += delta * (y - state.mean);
  } else if (state.ringHead === 0) {
    // Start over once per window, so rounding errors don't add up
    let mean = 0;
    let squares = 0;
    for (let i = 0; i < count; i++) {
      const delta = ring[i]! - mean;
      mean += delta / (i + 1);
      squares += delta * (ring[i]! - mean);
    }
    state.mean = mean;
    state.squares = squares;
  } else {
    const oldMean = state.mean;
    state.mean += (y - removed) / count;
    state.squares += (y - removed) * (y - state.mean + removed - oldMean);
  }
  const variance = Math.max(0, state.squares / count);
  if (fn === "rms") {
    return Math.sqrt(variance + state.mean * state.mean);
  }
  return count > 1 ? Math.sqrt(variance) : Number.NaN;
}

function medianOfSorted(sorted: Float64Array, count: number): number {
  return (sorted[(count - 1) >> 1]! + sorted[count >> 1]!) / 2;
}

/** Median of the distances from `median`, merged from both ends of the sorted values. */
function medianDeviation(sorted: Float64Array, count: number, median: number): number {
  let lo = 0;
  let hi = count - 1;
  // Drop the largest distances until the middle ones are left
  const drop = (count - 1) >> 1;
  for (let i = 0; i < drop; i++) {
    if (median - sorted[lo]! > sorted[hi]! - median) {
      lo += 1;
    } else {
      hi -= 1;
    }
  }
  const largest = Math.max(median - sorted[lo]!, sorted[hi]! - median);
  if (count % 2 === 1) {
    return largest;
  }
  if (median - sorted[lo]! > sorted[hi]! - median) {
    lo += 1;
  } else {
    hi -= 1;
  }
  return (largest + Math.max(median - sorted[lo]!, sorted[hi]! - median)) / 2;
}

/**
 * Compute derived y for rows [from, to): a time-series modifier like `.@delta` followed by the
 * scalar modifiers after it, then a function of a trailing window (a NaN sample restarts it, and
 * for all but outliers an infinite one).
 */
function deriveRows(
  points: PointColumns,
  from: number,
  to: number,
  out: Float64Array,
  state: DeriveState,
  modifiers: Immutable<StreamModifiers>,
  rollingFunction: RollingFunction,
): void {
  const windowSize = state.ring.length;
  let ys: Float64Array = points.y;
  if (modifiers.modifier != undefined) {
    applyStreamModifier(state.stream, modifiers, points.x, ys, from, to, out);
    if (windowSize <= 1) {
      return;
    }
    ys = out;
  }
  for (let i = from; i < to; i++) {
    let y = ys[i]!;
    if (windowSize > 1) {
      // An infinite value would stay in the running sums forever. The median drops it by itself.
      if (rollingFunction === "outliers" ? Number.isNaN(y) : !Number.isFinite(y)) {
        y = Number.NaN;
        state.ringSum = 0;
        state.ringCount = 0;
        state.mean = 0;
        state.squares = 0;
      } else if (rollingFunction !== "mean") {
        y = pushRolling(state, y, rollingFunction);
      } else {
        // Same operation order as a plain running sum so results match exactly
        state.ringSum += y;
        if (state.ringCount === windowSize) {
          state.ringSum -= state.ring[state.ringHead]!;
          state.ring[state.ringHead] = y;
          state.ringHead = (state.ringHead + 1) % windowSize;
        } else {
          state.ring[(state.ringHead + state.ringCount) % windowSize] = y;
          state.ringCount += 1;
        }
        y = state.ringSum / state.ringCount;
      }
    }
    out[i] = y;
  }
}

/**
 * Fill `dataset` with the rows of sorted columns that are in the viewport, downsampled to what the
 * viewport can show. Rows before `firstIdx` are skipped. `fullLength` is the number of preloaded
 * rows; a gap separates them from the current rows that follow. With `breakAtDropouts` one also
 * separates the rows before and after a dropout.
 */
function downsampleInto(
  dataset: Dataset,
  xs: Float64Array,
  ys: Float64Array,
  count: number,
  firstIdx: number,
  fullLength: number,
  valueAt: (i: number) => OriginalValue,
  viewport: Immutable<Viewport>,
  { breakAtDropouts = false }: { breakAtDropouts?: boolean } = {},
): void {
  // Trim the dataset down to the view area. Include one point on either side so it appears
  // to extend out of the view area. Points are sorted by x.
  const viewMin = viewport.bounds.x?.min;
  const viewMax = viewport.bounds.x?.max;
  const firstInView = viewMin != undefined ? lowerBound(xs, 0, count, viewMin) : 0;
  const afterView = viewMax != undefined ? upperBound(xs, 0, count, viewMax) : count;
  const startIdx = Math.max(firstIdx, firstInView - 1);
  const endIdx = Math.min(afterView + 1, count);

  const viewY = toValueBounds(dataset.transform, viewport.bounds.y);
  const needBounds =
    viewMin == undefined ||
    viewMax == undefined ||
    viewY?.min == undefined ||
    viewY.max == undefined;
  // Bounds skip the point before the view; plain locals keep this hot loop fast
  // MIN_VALUE is the smallest positive number, so all-negative data needs -MAX_VALUE here
  let xMin = Number.MAX_VALUE;
  let xMax = -Number.MAX_VALUE;
  let yMin = Number.MAX_VALUE;
  let yMax = -Number.MAX_VALUE;
  for (let i = startIdx; i < endIdx; i++) {
    const y = ys[i]!;
    if (needBounds && i >= firstInView && Number.isFinite(y)) {
      yMin = y < yMin ? y : yMin;
      yMax = y > yMax ? y : yMax;
    }
    const x = xs[i]!;
    if (needBounds && i >= firstInView && !Number.isNaN(x)) {
      xMin = x < xMin ? x : xMin;
      xMax = x > xMax ? x : xMax;
    }
  }

  const downsampleViewport = {
    width: viewport.size.width,
    height: viewport.size.height,
    bounds: {
      x: { min: viewMin ?? xMin, max: viewMax ?? xMax },
      y: {
        min: viewY?.min ?? yMin,
        max: viewY?.max ?? yMax,
      },
    },
  };

  // Each series gets its own budget: dividing a shared budget between series made plots with
  // many series coarse and jittery. The downsampler also caps points by pixel width.
  const maxPoints = MAX_POINTS;

  // We already have fewer items than the viewport width so there's no need to downsample
  //
  // Points could still "overlap" but we don't care because we are under our threshold for
  // the number of points we want to return for a dataset.
  //
  // This avoids situations where downsampling might resolve datums to the same pixel at
  // different zoom levels (due to pixel rounding for datums) as we zoom in and cause us to
  // remove data points and hide dots. This creates a counter-intuitive UX where dots can
  // dissapear when zooming in.
  const min = Math.min(downsampleViewport.width, maxPoints);
  const numItems = Math.max(0, endIdx - startIdx);

  let downsampledIndices: number[];
  if (numItems < min) {
    downsampledIndices = [];
    for (let i = startIdx; i < endIdx; i++) {
      downsampledIndices.push(i);
    }
  } else {
    // first/min/max/last per pixel column keeps spikes, and every drawn point is a real
    // sample, so tooltips on downsampled data show real values
    downsampledIndices =
      dataset.showLine === true
        ? downsampleTimeseriesColumns(xs, ys, startIdx, endIdx, downsampleViewport, maxPoints)
        : downsampleScatter(xs, ys, startIdx, endIdx, downsampleViewport);
  }

  // When a series is downsampled the points are disabled as a visual indicator that
  // data is downsampled.
  //
  // If show line is false then we must show points otherwise nothing will be displayed
  if (downsampledIndices.length < numItems && dataset.showLine === true) {
    dataset.pointRadius = 0;
  }

  // We only need to add the NaN entry if using lines and there is both full and current data
  // to create a discontinuity after the full data.
  let shouldAddNan = dataset.showLine === true && fullLength > 0;

  // A dropout narrower than two pixels is no visible gap
  const { min: drawnMin, max: drawnMax } = downsampleViewport.bounds.x;
  const pixelWidth = (drawnMax - drawnMin) / Math.max(downsampleViewport.width, 1);
  const dropouts =
    breakAtDropouts && dataset.showLine === true
      ? findDropouts(xs, startIdx, endIdx, count, 2 * pixelWidth)
      : [];
  let nextDropout = 0;

  for (const index of downsampledIndices) {
    const isAfterDropout = nextDropout < dropouts.length && index >= dropouts[nextDropout]!;
    while (nextDropout < dropouts.length && index >= dropouts[nextDropout]!) {
      nextDropout++;
    }
    // Add a NaN entry to create a discontinuity between the full data and the current data and
    // avoid the "long interpolated line" during preloading if the current playback head is
    // later in the data
    const isFirstCurrent = shouldAddNan && index >= fullLength;
    if (isFirstCurrent) {
      shouldAddNan = false;
    }
    if (isFirstCurrent || (isAfterDropout && dataset.data.length > 0)) {
      dataset.data.push({ x: NaN, y: NaN, value: NaN });
    }

    dataset.data.push({ x: xs[index]!, y: ys[index]!, value: valueAt(index) });
  }

  if (dataset.pointRadius === 0) {
    showNarrowPieces(dataset, pixelWidth);
  }
}

/** A piece between two gaps that is narrower than a pixel has no visible line: show its points */
function showNarrowPieces(dataset: Dataset, pixelWidth: number): void {
  const { data, borderWidth } = dataset;
  const narrow: [start: number, end: number][] = [];
  let start = 0;
  for (let i = 0; i <= data.length; i++) {
    if (i < data.length && !Number.isNaN(data[i]!.y)) {
      continue;
    }
    if (i > start && data[i - 1]!.x - data[start]!.x < pixelWidth) {
      narrow.push([start, i]);
    }
    start = i + 1;
  }
  if (narrow.length > 0) {
    const radii = new Array<number>(data.length).fill(0);
    for (const [from, to] of narrow) {
      radii.fill(pieceRadius(borderWidth), from, to);
    }
    dataset.pointRadius = radii;
  }
}

/** At least a pixel wide, also for thin lines */
function pieceRadius(lineWidth: Dataset["borderWidth"]): number {
  return Math.max(typeof lineWidth === "number" ? lineWidth / 2 : 0, 1);
}

export class TimestampDatasetsBuilderImpl {
  #seriesByKey = new Map<SeriesConfigKey, Series>();
  readonly #currentRowsPerSeries: number;

  public constructor(currentRowsPerSeries = CURRENT_ROWS_PER_SERIES) {
    this.#currentRowsPerSeries = currentRowsPerSeries;
  }
  /** Bumped on every data or series change; keys the analysis cache */
  #dataVersion = 0;
  #analysisCache?: { key: string; results: Map<SeriesConfigKey, AnalysisResult | undefined> };

  #viewportDatasets(viewport: Immutable<Viewport>): Dataset[] {
    if (viewport.analysis) {
      return this.#getAnalysisDatasets(viewport, viewport.analysis);
    }
    const datasets: Dataset[] = [];
    for (const series of this.#seriesByKey.values()) {
      if (!series.config.enabled) {
        continue;
      }
      const dataset: Dataset = {
        ...buildDatasetStyle(series.config),
        data: [],
      };

      datasets[series.config.configIndex] = dataset;

      const ys = this.#getY(series);
      const { drawAs, color } = series.config;
      if (drawAs === "shade" || drawAs === "shadeByValue") {
        dataset.shadeSpans = this.#shadeSpans(
          series,
          ys,
          viewport,
          drawAs === "shade" ? color : undefined,
        );
        continue;
      }
      downsampleInto(
        dataset,
        series.points.x,
        ys,
        series.points.length,
        this.#firstIdx(series),
        series.fullLength,
        this.#valueGetter(series, ys),
        viewport,
        series.config,
      );
    }

    return datasets;
  }

  #shadeSpans(
    { points, fullLength }: Series,
    y: Float64Array,
    { bounds, size }: Immutable<Viewport>,
    color: string | undefined,
  ): ShadeSpan[] {
    const dataRange = this.getDataXRange();
    if (!dataRange) {
      return [];
    }
    const view = {
      min: bounds.x?.min ?? dataRange.min,
      max: bounds.x?.max ?? dataRange.max,
    };
    const rows = { x: points.x, y, length: points.length, fullLength, endX: dataRange.max };
    return buildShadeSpans(rows, view, size.width, color);
  }

  public getViewportDatasets(viewport: Immutable<Viewport>): GetViewportDatasetsResult {
    const datasetsByConfigIndex = this.#viewportDatasets(viewport);
    const approximateSeries: number[] = [];
    // A spectrum needs evenly spaced samples: averaging over thinned ones doesn't remove every
    // frequency above what is left
    const isSpectrum = viewport.analysis?.mode === "fft";
    for (const series of this.#seriesByKey.values()) {
      const isApproximate =
        (series.currentApproximate && isDerivedSeries(series.config)) ||
        (isSpectrum && series.keepEvery > 1);
      if (series.config.enabled && isApproximate) {
        approximateSeries.push(series.config.configIndex);
      }
    }
    return {
      datasetsByConfigIndex,
      pathsWithMismatchedDataLengths: EMPTY_PATHS,
      ...(approximateSeries.length > 0 && { approximateSeries }),
    };
  }

  /** The first datum of a cross-message modifier has no previous datum, so it has no value */
  #firstIdx(series: Series): number {
    return NEEDS_PREVIOUS.includes(series.config.parsed.modifier ?? "") ? 1 : 0;
  }

  /** Spectrum or histogram lines; cached until data, series or analysis settings change. */
  #getAnalysisDatasets(
    viewport: Immutable<Viewport>,
    analysis: Immutable<PlotAnalysis>,
  ): Dataset[] {
    const key = JSON.stringify([this.#dataVersion, analysis]) ?? "";
    let cache = this.#analysisCache;
    if (cache?.key !== key) {
      cache = { key, results: new Map() };
      this.#analysisCache = cache;
    }
    const { results } = cache;
    const datasets: Dataset[] = [];
    for (const series of this.#seriesByKey.values()) {
      if (!series.config.enabled) {
        continue;
      }
      if (!results.has(series.config.key)) {
        results.set(series.config.key, this.#analyze(series, analysis));
      }
      const result = results.get(series.config.key);
      const dataset: Dataset = {
        ...buildDatasetStyle(series.config),
        showLine: true,
        stepped: false,
        pointRadius: 0,
        data: [],
      };
      datasets[series.config.configIndex] = dataset;
      if (!result) {
        continue;
      }
      const { x, y, valueAt } = result;
      if (analysis.mode === "fft") {
        downsampleInto(dataset, x, y, x.length, 0, 0, valueAt, viewport);
      } else {
        // Downsampling would drop bin corners and draw diagonals. Bins are capped (2 points each),
        // so the visible part of the outline is drawn as is, plus one point on either side so
        // lines leave the view at the right height.
        const viewMin = viewport.bounds.x?.min;
        const viewMax = viewport.bounds.x?.max;
        const start =
          viewMin != undefined ? Math.max(lowerBound(x, 0, x.length, viewMin) - 1, 0) : 0;
        const end =
          viewMax != undefined
            ? Math.min(upperBound(x, 0, x.length, viewMax) + 1, x.length)
            : x.length;
        for (let i = start; i < end; i++) {
          dataset.data.push({ x: x[i]!, y: y[i]!, value: valueAt(i) });
        }
      }
    }
    return datasets;
  }

  #analyze(series: Series, analysis: Immutable<PlotAnalysis>): AnalysisResult | undefined {
    const ys = this.#getY(series);
    const { x: xs, length } = series.points;
    const min = analysis.timeRange?.min;
    const max = analysis.timeRange?.max;
    const start = Math.max(
      this.#firstIdx(series),
      min != undefined ? lowerBound(xs, 0, length, min) : 0,
    );
    const end = max != undefined ? upperBound(xs, 0, length, max) : length;

    const groups = this.#groups(series);
    if (analysis.mode === "fft") {
      // Rows left by thinning hold extreme samples. Their groups' means are a low-pass instead, so
      // frequencies above what the rows can show don't turn up as lower ones.
      const meanX = xs.slice(start, end);
      const meanY = ys.slice(start, end);
      for (let i = start; i < end; i++) {
        const group = groups.get(i, xs[i]!, ys[i]!);
        if (group.count > 0) {
          meanX[i - start] = group.meanX;
          meanY[i - start] = group.mean;
        }
      }
      const spectrum = computeSpectrum(meanX, meanY, 0, end - start);
      return (
        spectrum && {
          ...spectrum,
          valueAt: (i) => `${formatNumber(spectrum.y[i]!)} @ ${formatNumber(spectrum.x[i]!)} Hz`,
        }
      );
    }
    const histogram = computeHistogram(ys, start, end, analysis.bins, groups);
    if (!histogram) {
      return undefined;
    }
    const { edges, counts } = histogram;
    return {
      x: histogram.x,
      y: histogram.y,
      valueAt: (i) => {
        // Outline points 2b+1 and 2b+2 are the top corners of bin b
        const bin = Math.min(Math.max((i - 1) >> 1, 0), counts.length - 1);
        return `${counts[bin]} in [${formatNumber(edges[bin]!)}, ${formatNumber(edges[bin + 1]!)}]`;
      },
    };
  }

  /**
   * The plotted value of each derived series (see `isDerivedSeries`) at `x`: its last sample at or
   * before `x`, indexed by config index. Other series are left out.
   */
  public getDerivedValuesAt(x: number): (OriginalValue | undefined)[] {
    const values: (OriginalValue | undefined)[] = [];
    for (const series of this.#seriesByKey.values()) {
      if (!series.config.enabled || !isDerivedSeries(series.config)) {
        continue;
      }
      const { points } = series;
      const i = upperBound(points.x, 0, points.length, x) - 1;
      if (i < this.#firstIdx(series)) {
        continue;
      }
      const ys = this.#getY(series);
      values[series.config.configIndex] = this.#valueGetter(series, ys)(i);
    }
    return values;
  }

  public getDataXRange(): Bounds1D | undefined {
    let min = Infinity;
    let max = -Infinity;
    for (const { config, points } of this.#seriesByKey.values()) {
      if (config.enabled && points.length > 0) {
        // rows are sorted by x
        min = Math.min(min, points.x[0]!);
        max = Math.max(max, points.x[points.length - 1]!);
      }
    }
    if (min > max) {
      return undefined;
    }
    // A single sample still needs a span to show
    return min === max ? { min: min - 0.5, max: max + 0.5 } : { min, max };
  }

  public getRangeStats(xRange: Immutable<Bounds1D>): RangeStat[] {
    const stats: RangeStat[] = [];
    for (const series of this.#seriesByKey.values()) {
      if (!series.config.enabled) {
        continue;
      }
      const { x: xs, length } = series.points;
      // Two more rows on either side, one of them maybe a gap: the mean x of a group can be inside
      // the range when its row isn't
      const start = Math.max(lowerBound(xs, 0, length, xRange.min) - 2, 0);
      const end = Math.min(upperBound(xs, start, length, xRange.max) + 2, length);
      const ys = this.#getY(series);
      const { configIndex } = series.config;
      const groups = this.#groups(series);
      const stat = computeSeriesStats(configIndex, xs, ys, start, end, xRange, groups);
      if (stat) {
        stats.push(stat);
      }
    }
    return stats;
  }

  public getCsvData(xRange?: Immutable<Bounds1D>): CsvDataset[] {
    const datasets: CsvDataset[] = [];
    for (const series of this.#seriesByKey.values()) {
      if (!series.config.enabled) {
        continue;
      }

      const { points } = series;
      const ys = this.#getY(series);
      const valueAt = this.#valueGetter(series, ys);
      const data: CsvDataset["data"] = [];
      for (let i = 0; i < points.length; i++) {
        const x = points.x[i]!;
        if (xRange && (x < xRange.min || x > xRange.max)) {
          continue;
        }
        data.push({
          x,
          y: ys[i]!,
          receiveTime: points.receiveTime(i),
          headerStamp: points.headerStamp(i),
          value: valueAt(i),
        });
      }
      datasets.push({
        label: series.config.messagePath,
        configIndex: series.config.configIndex,
        data,
      });
    }

    return datasets;
  }

  /** The samples behind each row of the plotted values, after `#getY` brought those up to date */
  #groups({ derived, points }: Series): SampleGroups {
    return derived?.current?.groups ?? points.groups;
  }

  /** Tooltips and CSV show the derived value, like they do for derivatives. */
  #valueGetter(series: Series, ys: Float64Array): (i: number) => OriginalValue {
    const { points } = series;
    if (ys === points.y) {
      return (i) => points.value(i);
    }
    const hasModifier = this.#streamModifiers(series).modifier != undefined;
    return (i) => {
      const y = ys[i]!;
      if (Number.isNaN(y)) {
        // A gap in the data keeps its original value, one from the derivation has none
        return hasModifier || !Number.isNaN(points.y[i]!) ? null : points.value(i);
      }
      return y;
    };
  }

  #streamModifiers(series: Series): Immutable<StreamModifiers> {
    const { modifier, unwrapFirst, modifiersAfter, mathAfter } = series.config.parsed;
    return modifier != undefined && STREAM_MODIFIERS.includes(modifier)
      ? { modifier, unwrapFirst, modifiersAfter, mathAfter }
      : {};
  }

  /**
   * y values after stream modifiers and smoothing. Derived values of preloaded rows are cached and
   * only extended when rows are appended. Current rows extend their own copy of the state, which
   * is dropped when current rows are reset or reordered.
   */
  #getY(series: Series): Float64Array {
    const modifiers = this.#streamModifiers(series);
    const smoothing = Math.min(Math.round(series.config.smoothing ?? 0), MAX_ROLLING_WINDOW);
    const { rollingFunction = "mean" } = series.config;
    if (modifiers.modifier == undefined && smoothing <= 1) {
      series.derived = undefined;
      return series.points.y;
    }

    const key =
      JSON.stringify([modifiers, smoothing, rollingFunction], (_key, value: unknown) =>
        typeof value === "bigint" ? `${value}n` : value,
      ) ?? "";
    const { points, fullLength } = series;
    let derived = series.derived;
    if (derived == undefined || derived.key !== key) {
      derived = { key, y: new Float64Array(0), upTo: 0, state: newDeriveState(smoothing) };
      series.derived = derived;
    }
    if (derived.y.length < points.x.length) {
      const y = new Float64Array(points.x.length);
      y.set(derived.y.subarray(0, Math.max(derived.upTo, derived.current?.upTo ?? 0)));
      derived.y = y;
    }
    deriveRows(
      points,
      derived.upTo,
      fullLength,
      derived.y,
      derived.state,
      modifiers,
      rollingFunction,
    );
    if (derived.upTo !== fullLength) {
      derived.upTo = fullLength;
      derived.current = undefined;
    }
    if (!derived.current) {
      // Late rows or changes to the derivation invalidate its running state. Once live rows
      // have been thinned, restarting can only use the rows we still have.
      series.currentApproximate = series.keepEvery > 1;
      derived.current = {
        upTo: fullLength,
        state: cloneDeriveState(derived.state),
        groups: new SampleGroups(),
      };
    }
    const { current } = derived;
    deriveRows(
      points,
      current.upTo,
      points.length,
      derived.y,
      current.state,
      modifiers,
      rollingFunction,
    );
    current.upTo = points.length;
    return derived.y;
  }

  /** Rows from `row` on changed; drop cached derived values from there. */
  #invalidate(series: Series, row: number): void {
    if (series.derived && row < series.derived.upTo) {
      // The running state is only kept at the cache end, so recompute from the start.
      // Out-of-order inserts into preloaded rows are rare (blocks load in time order).
      series.derived = undefined;
    }
  }

  /**
   * Append a current row. With `keepEvery` > 1, every `keepEvery` samples fold into one row: while
   * a group is open, its second-to-last row holds the sample furthest from the row before it (so
   * one-sample spikes survive) and its last row the newest sample, which is always plotted. A
   * finished group keeps the more extreme of the two. Gaps (NaN) are never folded.
   */
  #appendCurrent(series: Series, item: Immutable<DataItem>): void {
    const { points } = series;
    const gap = Number.isNaN(item.y);
    if (gap) {
      // A gap ends the open group as it is: its newest row stays, so the line reaches it
      series.headInputs = 0;
    } else if (series.headInputs >= 2) {
      // Derived values consume the samples being replaced first, so modifiers see every sample
      const ys = this.#getY(series);
      const newest = points.length - 1;
      const extreme = newest - 1;
      const ref = ys[Math.max(extreme - 1, 0)]!;
      if (Number.isNaN(ys[extreme]!) || Number.isNaN(ys[newest]!)) {
        // a derived gap: leave both rows as they are
        series.headInputs = 0;
      } else {
        const current = series.derived?.current;
        const [kept, dropped] =
          Math.abs(ys[newest]! - ref) >= Math.abs(ys[extreme]! - ref)
            ? [newest, extreme]
            : [extreme, newest];
        points.groups.merge(dropped, kept, points.x, points.y);
        current?.groups.merge(dropped, kept, points.x, ys);
        if (kept === newest) {
          points.copyRow(newest, extreme);
          current?.groups.copyRow(newest, extreme);
          ys[extreme] = ys[newest]!;
        }
        current?.groups.clear(newest);
        if (current) {
          current.upTo = newest;
        }
        if (series.headInputs < series.keepEvery) {
          points.set(newest, item);
          series.headInputs++;
          return;
        }
        points.truncate(newest);
        series.headInputs = 0;
      }
    }
    const grow = series.headInputs > 0 && series.headInputs < series.keepEvery;
    series.derived?.current?.groups.clear(points.length);
    points.push(item);
    series.headInputs = gap ? 0 : grow ? series.headInputs + 1 : 1;
  }

  /**
   * Halve the current rows of the series with the most of them until all fit the budget. Older
   * data loses resolution evenly (later samples are kept at the same rate) instead of being cut.
   */
  #enforceCurrentBudget(): boolean {
    let total = 0;
    for (const series of this.#seriesByKey.values()) {
      total += series.points.length - series.fullLength;
    }
    let thinned = false;
    const budget = this.#currentRowsPerSeries * this.#seriesByKey.size;
    while (total > budget) {
      let largest: Series | undefined;
      for (const series of this.#seriesByKey.values()) {
        const rows = series.points.length - series.fullLength;
        if (!largest || rows > largest.points.length - largest.fullLength) {
          largest = series;
        }
      }
      if (largest) {
        // derive every current row before thinning, then thin the derived values along with them
        this.#getY(largest);
      }
      const current = largest?.derived?.current;
      const derived = current && { y: largest!.derived!.y, groups: current.groups };
      const removed = largest?.points.halve(largest.fullLength, derived) ?? 0;
      if (current) {
        current.upTo = largest!.points.length;
      }
      if (!largest || removed === 0) {
        break;
      }
      largest.keepEvery *= 2;
      // the next sample starts a new group
      largest.headInputs = 0;
      total -= removed;
      thinned = true;
    }
    return thinned;
  }

  public applyActions(actions: Immutable<UpdateDataAction[]>): void {
    for (const action of actions) {
      this.applyAction(action);
    }
  }

  public applyAction(action: Immutable<UpdateDataAction>): void {
    // Appends bump the version themselves, only when they change data
    if (action.type !== "append-current") {
      this.#dataVersion += 1;
    }
    switch (action.type) {
      case "reset-current": {
        const series = this.#seriesByKey.get(action.series);
        if (!series) {
          return;
        }
        series.points.truncate(series.fullLength);
        if (series.derived) {
          series.derived.current = undefined;
        }
        series.keepEvery = 1;
        series.headInputs = 0;
        series.currentApproximate = false;
        break;
      }
      case "reset-full": {
        const series = this.#seriesByKey.get(action.series);
        if (!series) {
          return;
        }
        // keeps the underlying memory since we typically expect to fill it again
        series.points.remove(0, series.fullLength);
        series.fullLength = 0;
        this.#invalidate(series, 0);
        break;
      }
      case "append-current": {
        const series = this.#seriesByKey.get(action.series);
        if (!series) {
          return;
        }
        const { points, fullLength } = series;
        const lengthBefore = points.length;

        // trim current data to remove values present in the full data
        const lastX = fullLength > 0 ? points.x[fullLength - 1] : undefined;

        // Message times other than receive time can arrive out of order
        const needsSort = series.config.timestampMethod !== "receiveTime";
        const items = (needsSort ? action.items.toSorted(compareDatum) : action.items).filter(
          (item) => lastX == undefined || item.x > lastX,
        );
        // Items before the newest current row merge into place; the rest append (thinned)
        const newestX = points.length > fullLength ? points.x[points.length - 1]! : -Infinity;
        let split = 0;
        while (needsSort && split < items.length && items[split]!.x < newestX) {
          split++;
        }
        if (split > 0) {
          points.insert(fullLength, items.slice(0, split), points.length);
          series.headInputs = 0;
          if (series.derived) {
            series.derived.current = undefined;
          }
        }
        for (let i = split; i < items.length; i++) {
          this.#appendCurrent(series, items[i]!);
        }
        const thinned = this.#enforceCurrentBudget();
        if (thinned || items.length > 0 || points.length !== lengthBefore) {
          this.#dataVersion += 1;
        }
        break;
      }
      case "append-full": {
        const series = this.#seriesByKey.get(action.series);
        if (!series) {
          return;
        }
        const { points } = series;
        const oldFullLength = series.fullLength;

        if (series.config.timestampMethod !== "receiveTime") {
          // Batches are mostly already in order: merge instead of re-sorting everything
          const sorted = action.items.toSorted(compareDatum);
          this.#invalidate(series, points.insert(0, sorted, oldFullLength));
        } else if (oldFullLength > 0 && action.items[0]!.x < points.x[oldFullLength - 1]!) {
          // Earlier history (read around the playhead first): in order itself, merged into place
          this.#invalidate(series, points.insert(0, action.items, oldFullLength));
        } else {
          points.insert(oldFullLength, action.items);
        }
        if (series.derived) {
          // current rows shift and get trimmed below
          series.derived.current = undefined;
        }
        series.fullLength = oldFullLength + action.items.length;
        series.headInputs = 0;

        // trim current data to remove values present in the full data
        const fullLength = series.fullLength;
        if (fullLength > 0) {
          const lastX = points.x[fullLength - 1]!;
          let idx = fullLength;
          while (idx < points.length && points.x[idx]! <= lastX) {
            idx += 1;
          }
          points.remove(fullLength, idx);
        }
        if (points.length === fullLength) {
          series.keepEvery = 1;
          series.headInputs = 0;
          series.currentApproximate = false;
        }
        break;
      }
      case "shift-x": {
        // Stream modifiers and smoothing only use x differences, so derived values stay valid
        for (const { points, derived } of this.#seriesByKey.values()) {
          points.shiftX(action.delta);
          // the cached running state continues from the last derived row
          if (derived) {
            shiftStreamX(derived.state.stream, action.delta);
            if (derived.current) {
              shiftStreamX(derived.current.state.stream, action.delta);
              derived.current.groups.shiftX(action.delta);
            }
          }
        }
        break;
      }
      case "update-series-config": {
        const newSeries = new Map<SeriesConfigKey, Series>();
        for (const config of action.seriesItems) {
          const series = this.#seriesByKey.get(config.key) ?? {
            config,
            points: new PointColumns(),
            fullLength: 0,
            keepEvery: 1,
            headInputs: 0,
            currentApproximate: false,
          };
          series.config = config;
          newSeries.set(config.key, series);
        }
        this.#seriesByKey = newSeries;
        break;
      }
    }
  }
}
