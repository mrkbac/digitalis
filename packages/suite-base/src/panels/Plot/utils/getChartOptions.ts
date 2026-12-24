// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { ChartOptions, Scale, Tick, Ticks } from "chart.js";
import { formatNumber } from "chart.js/helpers";

import { ChartOptionsPlot } from "@digitalis/suite-base/panels/Plot/types";
// Not the package index: it pulls MUI component styles and icons, which crash in a worker
import { fontMonospace } from "@digitalis/theme/src/typography";

/**
 * The step between the ticks chart.js generated, leaving out the axis min/max it adds as edge
 * ticks (they sit off the step). Undefined when fewer than two ticks are on the step.
 */
export function tickStep(
  scale: Pick<Scale, "min" | "max">,
  ticks: readonly { value: number }[],
): number | undefined {
  const last = ticks.length - 1;
  const inner = ticks.filter(
    (tick, index) =>
      !(index === 0 && tick.value === scale.min) && !(index === last && tick.value === scale.max),
  );
  const step = inner.length >= 2 ? Math.abs(inner[1]!.value - inner[0]!.value) : undefined;
  return step != undefined && step > 0 && Number.isFinite(step) ? step : undefined;
}

/** Decimals a tick step needs, ignoring float noise (6.1 % 1 is 0.0999…6, still 1 decimal) */
function stepDecimals(step: number): number {
  const fraction = Number((step % 1).toPrecision(12));
  // a fractional step >= 1 needs its fraction's decimals
  return Math.min(20, Math.max(0, -Math.floor(Math.log10(fraction > 0 ? fraction : step))));
}

/**
 * chart.js picks a tick label's decimals from the gap to its neighbor, or from the label's own
 * fraction, so an axis edge tick (its min or max, e.g. -108.992) and an axis with one tick on the
 * step got more or fewer decimals than the rest, changing as a live window slides ("328",
 * "328.4", "328.45"), and the axis width jumped. Every tick gets the decimals of the step instead.
 * With fewer than two ticks on the step, the step is over half the axis span, so half the span
 * gives its decimals; they then change only when the span does.
 */
export function formatLinearTick(
  this: Scale,
  value: number | string,
  index: number,
  ticks: Tick[],
): string {
  if (typeof value === "string") {
    return value;
  }
  if (this.type === "logarithmic") {
    return Ticks.formatters.logarithmic.call(this, value, index, ticks);
  }
  const maxTick = Math.max(Math.abs(ticks[0]?.value ?? 0), Math.abs(ticks.at(-1)?.value ?? 0));
  const step = tickStep(this, ticks);
  const halfSpan = Math.abs(this.max - this.min) / 2;
  // chart.js's scientific notation for tiny and huge numbers stays as it is
  if (
    maxTick < 1e-4 ||
    maxTick > 1e15 ||
    (step == undefined && !(halfSpan > 0 && Number.isFinite(halfSpan)))
  ) {
    return Ticks.formatters.numeric.call(this, value, index, ticks);
  }
  const decimals =
    step != undefined
      ? stepDecimals(step)
      : Math.min(20, Math.max(0, -Math.floor(Math.log10(halfSpan))));
  return formatNumber(value, this.chart.options.locale ?? navigator.language, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export const getChartOptions = ({
  devicePixelRatio,
  gridColor,
  tickColor,
}: ChartOptionsPlot): ChartOptions<"scatter"> => ({
  maintainAspectRatio: false,
  // Keeps the y labels off the panel's edge
  layout: { padding: { left: 4 } },
  animation: false,
  elements: { line: { tension: 0 } },
  interaction: {
    intersect: false,
    mode: "x",
  },
  devicePixelRatio,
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
        color: gridColor,
      },
      ticks: {
        font: {
          family: fontMonospace,
          size: 10,
        },
        color: tickColor,
        maxRotation: 0,
      },
    },
    y: {
      type: "linear",
      display: true,
      grid: {
        color: gridColor,
      },
      ticks: {
        font: {
          family: fontMonospace,
          size: 10,
        },
        color: tickColor,
        padding: 0,
        precision: 3,
        callback: formatLinearTick,
      },
    },
    // Secondary y-axis, shown once a series is assigned to it.
    y2: {
      type: "linear",
      display: false,
      position: "right",
      grid: {
        color: gridColor,
        display: false,
      },
      ticks: {
        font: {
          family: fontMonospace,
          size: 10,
        },
        color: tickColor,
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
