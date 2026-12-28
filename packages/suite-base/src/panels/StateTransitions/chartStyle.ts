// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Runs in the chart worker

import {
  type ChartOptions,
  Interaction,
  type InteractionItem,
  type InteractionModeFunction,
  type LinearScaleOptions,
  type PointElement,
  Ticks,
} from "chart.js";
import { getRelativePosition } from "chart.js/helpers";
import type { Context as DatalabelContext } from "chartjs-plugin-datalabels";

import type { ChartDatum } from "@digitalis/suite-base/components/TimeBasedChart/types";
// Not the package index: it pulls MUI component styles and icons, which crash in a worker
import { fontMonospace } from "@digitalis/theme/src/typography";

declare module "chart.js" {
  interface InteractionModeMap {
    lastX: InteractionModeFunction;
  }
}

/**
 * The last point of each dataset before the cursor: the state it is in there. The built-in modes
 * snap to the nearest point, which can be the state after it.
 */
const lastX: InteractionModeFunction = (chart, event, _options, useFinalPosition) => {
  const position = getRelativePosition(event, chart);
  const lastItems: InteractionItem[] = [];
  Interaction.evaluateInteractionItems(chart, "x", position, (element, datasetIndex, index) => {
    const center = element.getCenterPoint(useFinalPosition);
    if (center.x != undefined && center.x <= position.x) {
      lastItems[datasetIndex] = { element, datasetIndex, index };
    }
  });
  return lastItems.filter(Boolean);
};

const edgeTickFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function labelColor({ dataset, dataIndex }: DatalabelContext): string {
  const datum = dataset.data[dataIndex] as ChartDatum;
  return datum?.labelTextColor ?? datum?.labelColor ?? "white";
}

/** Turns the options of a plot into those of colored state bands with labels. */
export function applyStateStyle(options: ChartOptions<"scatter">): void {
  Interaction.modes.lastX = lastX;
  options.font = { family: fontMonospace };
  // New datasets ignore the line border and reused ones include it, so the plot area would jump
  options.layout = { ...options.layout, autoPadding: false };
  options.interaction = { intersect: false, mode: "lastX" };
  options.datasets = {
    scatter: {
      segment: {
        borderColor: ({ p0 }) => (p0 as PointElement & { raw?: ChartDatum }).raw?.labelColor,
      },
    },
  };

  const { x, y } = options.scales ?? {};
  if (x) {
    x.border = { display: false };
    x.afterFit = undefined;
    // The edge labels keep their width while the bounds move
    (x.ticks as LinearScaleOptions["ticks"]).callback = function (value, index, ticks) {
      return index === 0 || index === ticks.length - 1
        ? edgeTickFormat.format(value as number)
        : Ticks.formatters.numeric.call(this, value as number, index, ticks);
    };
  }
  if (y) {
    // Each row is a series; its name lies over the chart
    y.ticks = { display: false };
    y.grid = { display: false };
  }

  options.plugins = {
    ...options.plugins,
    zoom: { zoom: { enabled: true, mode: "x" }, pan: { enabled: true, mode: "x" } },
    datalabels: {
      display: "auto",
      anchor: "center",
      align: -45,
      offset: 0,
      clip: true,
      font: { family: fontMonospace, size: 10, weight: "bold" },
      color: labelColor,
      // null hides the label
      formatter: (datum: ChartDatum) => datum?.label ?? null,
    },
  };
}
