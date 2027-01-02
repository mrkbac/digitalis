// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { parseConstantPath } from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import { TimestampMethod } from "@digitalis/suite-base/util/time";

export type BasePlotPath = {
  value: string;
  enabled: boolean;
};

/** "shade" colors where the value isn't 0 (false), "shadeByValue" gives each value its own color */
export type PlotDrawAs = "line" | "shade" | "shadeByValue";

/**
 * What a series' rolling window computes for each sample. "outliers" replaces samples far from the
 * window's median with that median.
 */
export type RollingFunction = "mean" | "rms" | "stdDev" | "outliers";

export type PlotPath = BasePlotPath & {
  color?: string;
  label?: string;
  timestampMethod: PlotTimestampMethod;
  /** Message path of the series' time, for the "customField" timestamp method. Same topic as `value`. */
  timestampPath?: string;
  showLine?: boolean;
  lineSize?: number;
  /** Unset is solid for series and dashed for reference lines. */
  lineStyle?: PlotLineStyle;
  /** Dash pattern in pixels (on, off, …) replacing `lineStyle`'s while comparing; never saved. */
  lineDash?: readonly number[];
  /** "step" holds each value until the next sample (sample-and-hold). */
  lineInterpolation?: PlotInterpolation;
  /** Time plots: break the line where the topic stopped sending for long; on if unset */
  breakAtDropouts?: boolean;
  /** `id` of the secondary y-axis the series is drawn against; unset or unknown is the primary. */
  yAxisId?: string;
  /** The series is drawn at `value * yScale + yOffset`, see `seriesTransform`; 1 and 0 if unset */
  yScale?: number;
  yOffset?: number;
  /** Per-series x-value path for "Path (accumulated)" plots; falls back to the panel x-axis path. */
  xValuePath?: string;
  /** Trailing rolling window in samples for timestamp plots. 0 or unset disables it. */
  smoothing?: number;
  /** Time plots: color the background instead of drawing a line; a line if unset */
  drawAs?: PlotDrawAs;
  /** What the window computes; the average if unset */
  rollingFunction?: RollingFunction;
  /** Reference lines only: "x" draws a vertical line at the value instead of a horizontal one. */
  referenceLineAxis?: PlotReferenceLineAxis;
  /** Horizontal reference lines only: shade where series are above or below the line (time plots). */
  referenceLineShade?: PlotReferenceLineShade;
  /** Message path of the series to shade; unset shades every series on the line's y axis. */
  referenceLineShadeSeries?: string;
};

export type PlotReferenceLineAxis = "y" | "x";
export type PlotReferenceLineShade = "none" | "above" | "below";
export type PlotInterpolation = "linear" | "step";
export type PlotLineStyle = "solid" | "dashed" | "dotted";
export type PlotYAxis = "primary" | "secondary";
export type PlotTimeWindow = "automatic" | "sliding" | "fixed";
export type PlotPlaybackBarPosition = "right" | "center";
/** x labels: seconds since start, wall-clock time, or seconds before the current time */
export type PlotXAxisDisplayMethod = "relative" | "absolute" | "relativeToNow";
export type PlotAxisScalesMode = "independent" | "lockedScales";
/** "fft" plots each series' frequency spectrum, "histogram" its value distribution */
export type PlotMode = "time" | "fft" | "histogram";
/** Which samples an FFT or histogram uses: the time window the time plot would show, or all */
export type PlotAnalysisRange = "visible" | "all";
export type PlotSecondaryAxis = {
  id: string;
  label?: string;
  min?: number;
  max?: number;
  showTickLabels?: boolean;
  showGridLines?: boolean;
  logScale?: boolean;
};
/** Where a series' x value comes from on a time plot */
export type PlotTimestampMethod = TimestampMethod | "customField";

export type PlotXAxisVal =
  // x-axis is either receive time since start or header stamp since start
  | "timestamp"
  // The message path values from the latest message for each series. The x-axis is the array
  // "index" of the item and y-axis is the item value
  | "index"
  // The x-axis are values from message path items (accumulated). Each series produces y-values from
  // its message path items. Each y-value pairs with the x-axis message received last at or before it
  // (the same message when both paths share a topic), by its index within that message.
  | "custom"
  // Similar to "index" mode except the x-axis the message path item values and the y-axis are the
  // correspondible series message path value at the same array index. Only the latest message is used
  // for x-axis and each series
  | "currentCustom";

/**
 * A "reference line" plot path is a value that reads no topic, like `1.5` or `$limit * 2`. It
 * creates a horizontal line on the plot at the specified value.
 * @returns true if the series config is a reference line
 */
export function isReferenceLinePlotPathType(path: Immutable<PlotPath>): boolean {
  // The whole value: `2 * /a.x` is an expression, not a line at 2
  const value = path.value.trim();
  return value !== "" && (!Number.isNaN(Number(value)) || parseConstantPath(value) != undefined);
}

/** Id of the secondary axis this app creates; imported layouts may use others. */
export const SECONDARY_AXIS_ID = "secondary";

export function isOnSecondaryAxis(
  config: Immutable<Pick<PlotConfig, "secondaryAxes">>,
  path: Immutable<Pick<PlotPath, "yAxisId">>,
): boolean {
  const axis = config.secondaryAxes?.[0];
  return axis != undefined && path.yAxisId != undefined && axis.id === path.yAxisId;
}

/**
 * Coalesces null, undefined and empty string to undefined.
 */
export function presence<T>(value: undefined | T): undefined | T {
  if (value === "") {
    return undefined;
  }

  return value ?? undefined;
}

export function plotPathDisplayName(path: Readonly<PlotPath>, index: number): string {
  return presence(path.label) ?? presence(path.value) ?? `Series ${index + 1}`;
}
/** "auto" fits the visible data; "hold" never shrinks the axes while the view slides */
export type PlotYRangeMode = "auto" | "hold";

export type PlotLegendDisplay = "floating" | "top" | "left" | "none";

/**
 * A configured y bound as a number. Saved layouts store bounds as strings or numbers, and an
 * empty string or anything non-numeric means "auto" (`+""` would otherwise pin the axis at 0).
 */
export function yBound(value: string | number | undefined): number | undefined {
  if (value == undefined || (typeof value === "string" && value.trim() === "")) {
    return undefined;
  }
  const bound = Number(value);
  return Number.isFinite(bound) ? bound : undefined;
}

export type PlotConfig = {
  paths: PlotPath[];
  minXValue?: number;
  maxXValue?: number;
  minYValue?: string | number;
  maxYValue?: string | number;
  /** Auto-scaling of the y axes; unset is "auto" */
  yRangeMode?: PlotYRangeMode;
  showLegend: boolean;
  legendDisplay: PlotLegendDisplay;
  showPlotValuesInLegend: boolean;
  showXAxisLabels: boolean;
  showYAxisLabels: boolean;
  isSynced: boolean;
  xAxisVal: PlotXAxisVal;
  xAxisPath?: BasePlotPath;
  xAxisLabel?: string;
  yAxisLabel?: string;
  showXAxisGrid?: boolean;
  showYAxisGridLines?: boolean;
  /** Logarithmic primary y-axis */
  yAxisLogScale?: boolean;
  /** Only the first one is drawn, when at least one series uses it. */
  secondaryAxes?: PlotSecondaryAxis[];
  /** Unset on older layouts; see getTimeWindow. */
  timeWindowMode?: PlotTimeWindow;
  playbackBarPosition?: PlotPlaybackBarPosition;
  xAxisDisplayMethod?: PlotXAxisDisplayMethod;
  /** "lockedScales" locks one x unit to one y unit (path x-axis plots only). */
  axisScalesMode?: PlotAxisScalesMode;
  followingViewWidth?: number;
  /** Unset on older layouts; see getPlotMode. */
  plotMode?: PlotMode;
  /** FFT and histogram input range. Unset means "visible". */
  analysisRange?: PlotAnalysisRange;
  /** Histogram bin count; unset picks one automatically */
  histogramBins?: number;
  sidebarDimension: number;
  [PANEL_TITLE_CONFIG_KEY]?: string;
};

/**
 * The time window of a timestamp plot. Older layouts have no `timeWindowMode` and express it through
 * `followingViewWidth` (sliding) or `minXValue`/`maxXValue` (fixed).
 */
export function getTimeWindow(config: Immutable<PlotConfig>): PlotTimeWindow {
  if (config.timeWindowMode) {
    return config.timeWindowMode;
  }
  if (config.followingViewWidth != undefined) {
    return "sliding";
  }
  if (config.minXValue != undefined || config.maxXValue != undefined) {
    return "fixed";
  }
  return "automatic";
}

/** FFT and histogram are views of time plots; other x-axis modes always plot over their x. */
export function getPlotMode(
  config: Immutable<Pick<PlotConfig, "xAxisVal" | "plotMode">>,
): PlotMode {
  return config.xAxisVal === "timestamp" ? (config.plotMode ?? "time") : "time";
}
