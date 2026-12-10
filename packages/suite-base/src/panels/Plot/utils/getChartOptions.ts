// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { ChartOptions, Scale, Tick, Ticks } from "chart.js";

import { ChartOptionsPlot } from "@digitalis/suite-base/panels/Plot/types";
// Not the package index: it pulls MUI component styles and icons, which crash in a worker
import { fontMonospace } from "@digitalis/theme/src/typography";

/**
 * chart.js formats a tick that is not a whole number with as many decimals as its own fraction
 * needs, so a panned axis's edge tick (its min or max, e.g. -108.992) gets more decimals than the
 * inner ticks (-100) and the axis width jumps as you pan. Round every tick to the decimals of the
 * inner tick step first, so the edges read like the rest (-109).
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
  // the gaps between inner ticks are the step; the edges sit off it
  const step = Math.abs(
    ticks.length > 3
      ? ticks[2]!.value - ticks[1]!.value
      : (ticks[1]?.value ?? 0) - (ticks[0]?.value ?? 0),
  );
  // same rule chart.js uses for a step: a fractional step >= 1 needs its fraction's decimals
  const fraction = step % 1;
  const decimals = Math.max(0, -Math.floor(Math.log10(fraction > 0 ? fraction : step)));
  // toFixed takes at most 100 decimals, and chart.js shows tiny ranges in scientific notation
  // anyway: leave those to it rather than rounding them to 0
  if (!(step > 0 && Number.isFinite(step)) || decimals > 20) {
    return Ticks.formatters.numeric.call(this, value, index, ticks);
  }
  return Ticks.formatters.numeric.call(this, Number(value.toFixed(decimals)), index, ticks);
}

export const getChartOptions = ({
  devicePixelRatio,
  gridColor,
  tickColor,
}: ChartOptionsPlot): ChartOptions<"scatter"> => ({
  maintainAspectRatio: false,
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
