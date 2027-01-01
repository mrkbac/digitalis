// SPDX-License-Identifier: MPL-2.0

import type { Immutable } from "@digitalis/suite";
import type { Bounds1D } from "@digitalis/suite-base/types/Bounds";

import type { YScale } from "../types";
import type { PlotPath } from "./config";

/**
 * Where a series is drawn on its y axis: at `value * scale + offset`. Only the drawing moves, so
 * the legend, tooltips, statistics and exports keep the values.
 */
export type SeriesTransform = { scale: number; offset: number };

type YAxis = Immutable<Pick<YScale, "min" | "max" | "top" | "bottom" | "log">>;

/** Share of the axis left free on each side by `fitTransform` */
const FIT_MARGIN = 0.05;

/** The series' transform, or undefined if it is drawn at its values. A scale of 0 is none. */
export function seriesTransform({
  yScale,
  yOffset,
}: Immutable<Pick<PlotPath, "yScale" | "yOffset">>): SeriesTransform | undefined {
  const scale = yScale != undefined && Number.isFinite(yScale) && yScale !== 0 ? yScale : 1;
  const offset = yOffset != undefined && Number.isFinite(yOffset) ? yOffset : 0;
  return scale === 1 && offset === 0 ? undefined : { scale, offset };
}

/** The settings of a transform; those that do nothing are left out */
export function transformToSettings({
  scale,
  offset,
}: SeriesTransform): Pick<PlotPath, "yScale" | "yOffset"> {
  return {
    yScale: scale === 1 ? undefined : scale,
    yOffset: offset === 0 ? undefined : offset,
  };
}

export function drawnY(transform: Immutable<SeriesTransform> | undefined, value: number): number {
  return transform ? value * transform.scale + transform.offset : value;
}

/** The values of the series between `bounds` of the y axis */
export function toValueBounds(
  transform: Immutable<SeriesTransform> | undefined,
  bounds: Immutable<Partial<Bounds1D>> | undefined,
): Immutable<Partial<Bounds1D>> | undefined {
  if (!transform || !bounds) {
    return bounds;
  }
  const toValue = (y: number | undefined) =>
    y != undefined ? (y - transform.offset) / transform.scale : undefined;
  const [min, max] = [toValue(bounds.min), toValue(bounds.max)];
  return transform.scale < 0 ? { min: max, max: min } : { min, max };
}

/** Moves the series up by `pixels`. A log axis moves it by scaling it. */
export function shiftTransform(
  transform: SeriesTransform,
  axis: YAxis,
  pixels: number,
): SeriesTransform {
  const share = pixels / (axis.bottom - axis.top);
  if (!Number.isFinite(share)) {
    return transform;
  }
  return axis.log === true
    ? multiply(transform, Math.pow(axis.max / axis.min, share))
    : {
        scale: transform.scale,
        offset: roundOffset(transform.offset + share * (axis.max - axis.min), axis),
      };
}

/** Stretches the series by `factor`, away from the canvas pixel `pixelY` */
export function zoomTransform(
  transform: SeriesTransform,
  axis: YAxis,
  factor: number,
  pixelY: number,
): SeriesTransform {
  if (!Number.isFinite(factor) || factor <= 0) {
    return transform;
  }
  if (axis.log === true) {
    return multiply(transform, factor);
  }
  const share = (axis.bottom - pixelY) / (axis.bottom - axis.top);
  const fixed = axis.min + share * (axis.max - axis.min);
  return pinned(
    transform.scale * factor,
    (fixed - transform.offset) / transform.scale,
    fixed,
    axis,
  );
}

/** Makes values from `range.min` to `range.max` fill the axis; undefined if they can't */
export function fitTransform(axis: YAxis, range: Immutable<Bounds1D>): SeriesTransform | undefined {
  if (axis.log === true) {
    if (range.max <= 0) {
      return undefined;
    }
    // A log axis can't stretch the values, so their middle goes to its middle. Values up to 0 have
    // no place on it: then the largest goes to the top.
    const factor =
      range.min > 0
        ? Math.sqrt((axis.min * axis.max) / (range.min * range.max))
        : axis.max / range.max;
    return multiply({ scale: 1, offset: 0 }, factor);
  }
  const middle = (axis.min + axis.max) / 2;
  const scale = ((axis.max - axis.min) * (1 - 2 * FIT_MARGIN)) / (range.max - range.min);
  return pinned(Number.isFinite(scale) ? scale : 1, (range.min + range.max) / 2, middle, axis);
}

/** "×3000 +12", or "" for none */
export function formatTransform(transform: Immutable<SeriesTransform> | undefined): string {
  if (!transform) {
    return "";
  }
  const { scale, offset } = transform;
  const parts = [];
  if (scale !== 1) {
    parts.push(`×${Number(scale.toPrecision(3))}`);
  }
  if (offset !== 0) {
    parts.push(`${offset < 0 ? "−" : "+"}${Number(Math.abs(offset).toPrecision(3))}`);
  }
  return parts.join(" ");
}

function multiply({ scale, offset }: SeriesTransform, factor: number): SeriesTransform {
  return Number.isFinite(factor) && factor > 0
    ? { scale: roundScale(scale * factor), offset: offset * factor }
    : { scale, offset };
}

/** The transform with `scale` that draws `value` at `y` */
function pinned(scale: number, value: number, y: number, axis: YAxis): SeriesTransform {
  const rounded = roundScale(scale);
  return { scale: rounded, offset: roundOffset(y - value * rounded, axis) };
}

/** Short numbers for the settings */
function roundScale(scale: number): number {
  return Number(scale.toPrecision(4));
}

/** To a step that is too small to see on the axis */
function roundOffset(offset: number, axis: YAxis): number {
  const digits = 4 - Math.ceil(Math.log10(axis.max - axis.min));
  return digits >= 0 && digits <= 100
    ? Number(offset.toFixed(digits))
    : Math.round(offset * Math.pow(10, digits)) / Math.pow(10, digits);
}
