// SPDX-License-Identifier: MPL-2.0

import { fontMonospace } from "@digitalis/theme";

import { PX_PER_Y_UNIT, Y_AXIS_MAX } from "./hooks/constants";
import type { StateTransitionRow } from "./hooks/types";
import { stateTransitionPathDisplayName } from "./shared";
import type { StateTransitionPath } from "./types";

const INSET_PX = 8;

type ChartImageOptions = {
  paths: readonly StateTransitionPath[];
  /** One per path. */
  rows: readonly StateTransitionRow[];
  background: string;
  textColor: string;
  fontFamily: string;
  laneTextColor: (color: string) => string;
};

/**
 * The chart as a PNG, with the series names and lane labels that lie over it as page elements.
 * `chart` may be the placeholder of a canvas drawn in a worker, which can be drawn but not encoded.
 */
export async function chartToPng(
  chart: HTMLCanvasElement,
  { paths, rows, background, textColor, fontFamily, laneTextColor }: ChartImageOptions,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = chart.width;
  canvas.height = chart.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to create a 2D context to export the chart");
  }
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(chart, 0, 0);

  const width = chart.clientWidth;
  ctx.scale(canvas.width / width, canvas.height / chart.clientHeight);
  ctx.textBaseline = "middle";
  const drawLabel = (text: string, x: number, y: number, height: number, color: string) => {
    const labelWidth = ctx.measureText(text).width;
    const left = ctx.textAlign === "right" ? x - labelWidth : x;
    ctx.globalAlpha = 0.67;
    ctx.fillStyle = background;
    ctx.fillRect(left - 2, y - height / 2, labelWidth + 4, height);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };

  // The y axis points up, so rows and lanes further down have more negative values
  for (const [index, path] of paths.entries()) {
    const row = rows[index];
    if (!row) {
      continue;
    }
    ctx.font = `10px ${fontMonospace}`;
    ctx.textAlign = "right";
    for (const lane of row.lanes ?? []) {
      const y = (Y_AXIS_MAX - lane.y) * PX_PER_Y_UNIT;
      drawLabel(lane.label, width - INSET_PX, y, 12, laneTextColor(lane.color));
    }
    ctx.font = `12px ${fontFamily}`;
    ctx.textAlign = "left";
    const name = stateTransitionPathDisplayName(path, index);
    drawLabel(name, INSET_PX, -row.top * PX_PER_Y_UNIT + 14, 18, textColor);
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error(`Failed to create an image from ${canvas.width}x${canvas.height} canvas`));
      }
    }, "image/png");
  });
}
