// SPDX-License-Identifier: MPL-2.0

import type { Map as MapLibreMap } from "maplibre-gl";

/** Pictures are drawn at least this sharp, so they look good in a report from any screen. */
const MIN_PIXEL_RATIO = 2;
const MARGIN = 10;
const PADDING = 6;
const LINE_HEIGHT = 15;
const LEGEND_WIDTH = 180;
const FONT = "11px system-ui, sans-serif";
const BOLD_FONT = "600 11px system-ui, sans-serif";

export type PictureLegend = {
  title: string;
  range: [number, number];
  /** Colors from the low to the high end of `range` */
  colors: readonly string[];
};

/** `text` in lines of at most `maxWidth`; a single longer word gets a line of its own. */
export function wrapText(
  text: string,
  maxWidth: number,
  widthOf: (text: string) => number,
): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last != undefined && widthOf(`${last} ${word}`) <= maxWidth) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else {
      lines.push(word);
    }
  }
  return lines;
}

/** Copies the map at a higher resolution, all before the browser shows the next frame. */
function drawMap(map: MapLibreMap, picture: HTMLCanvasElement): number {
  const canvas = map.getCanvas();
  const sharpen = map.getPixelRatio() < MIN_PIXEL_RATIO;
  try {
    if (sharpen) {
      map.setPixelRatio(MIN_PIXEL_RATIO);
    }
    // The drawn frame can only be read until the browser takes it, so draw one right here
    map.redraw();
    picture.width = canvas.width;
    picture.height = canvas.height;
    const ctx = picture.getContext("2d")!;
    ctx.fillStyle = getComputedStyle(map.getContainer().parentElement!).backgroundColor;
    ctx.fillRect(0, 0, picture.width, picture.height);
    ctx.drawImage(canvas, 0, 0);
  } finally {
    if (sharpen) {
      // Undefined follows the screen again, also after moving the window to another one. The type
      // only allows numbers.
      map.setPixelRatio(undefined as unknown as number);
      map.redraw();
    }
  }
  return picture.width / map.getContainer().clientWidth;
}

/**
 * The map as shown, with its measurement labels, scale bar and color legends. The credits of the
 * map providers are always in it, also while the map has them folded away: their terms ask for it.
 */
export async function mapToPng(map: MapLibreMap, legends: readonly PictureLegend[]): Promise<Blob> {
  const container = map.getContainer();
  const picture = document.createElement("canvas");
  const scale = drawMap(map, picture);
  const ctx = picture.getContext("2d")!;
  // From here on in the map's CSS pixels
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";
  const { clientWidth: width, clientHeight: height } = container;
  const origin = container.getBoundingClientRect();
  const widthOf = (text: string) => ctx.measureText(text).width;
  const box = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.fill();
  };

  for (const label of container.querySelectorAll<HTMLElement>(".maplibregl-marker")) {
    const rect = label.getBoundingClientRect();
    const [x, y] = [rect.left - origin.left, rect.top - origin.top];
    box(x, y, rect.width, rect.height, "rgba(20, 20, 24, 0.82)");
    ctx.font = BOLD_FONT;
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    const lines = label.textContent.split("\n");
    lines.forEach((line, i) => {
      ctx.fillText(line, x + rect.width / 2, y + ((i + 0.5) * rect.height) / lines.length);
    });
  }

  const attribution = container.querySelector(".maplibregl-ctrl-attrib");
  const { backgroundColor, color } = getComputedStyle(attribution ?? container);
  let bottom = height;
  const credits =
    attribution?.querySelector(".maplibregl-ctrl-attrib-inner")?.textContent.trim() ?? "";
  if (credits) {
    ctx.font = FONT;
    const lines = wrapText(credits, width - 2 * PADDING, widthOf);
    const w = Math.max(...lines.map(widthOf)) + 2 * PADDING;
    const h = lines.length * LINE_HEIGHT + 4;
    bottom -= h;
    box(width - w, bottom, w, h, backgroundColor);
    ctx.fillStyle = color;
    ctx.textAlign = "right";
    lines.forEach((line, i) => {
      ctx.fillText(line, width - PADDING, bottom + 2 + (i + 0.5) * LINE_HEIGHT);
    });
  }

  ctx.textAlign = "left";
  const scaleBar = container.querySelector<HTMLElement>(".maplibregl-ctrl-scale");
  if (scaleBar) {
    const w = scaleBar.offsetWidth;
    const h = 18;
    bottom -= h + MARGIN;
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(MARGIN, bottom, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MARGIN, bottom);
    ctx.lineTo(MARGIN, bottom + h);
    ctx.lineTo(MARGIN + w, bottom + h);
    ctx.lineTo(MARGIN + w, bottom);
    ctx.stroke();
    ctx.font = FONT;
    ctx.fillStyle = color;
    ctx.fillText(scaleBar.textContent, MARGIN + PADDING, bottom + h / 2);
  }

  for (const { title, range, colors } of legends) {
    ctx.font = FONT;
    const inner = LEGEND_WIDTH - 2 * PADDING;
    const lines = wrapText(title, inner, widthOf);
    const h = (lines.length + 1) * LINE_HEIGHT + 8 + 2 * PADDING;
    bottom -= h + MARGIN / 2;
    box(MARGIN, bottom, LEGEND_WIDTH, h, backgroundColor);
    const x = MARGIN + PADDING;
    let y = bottom + PADDING;
    ctx.fillStyle = color;
    for (const line of lines) {
      // Squeezed when a single word, such as a long topic, is wider than the legend
      ctx.fillText(line, x, y + LINE_HEIGHT / 2, inner);
      y += LINE_HEIGHT;
    }
    const gradient = ctx.createLinearGradient(x, 0, x + inner, 0);
    colors.forEach((stop, i) => {
      gradient.addColorStop(i / (colors.length - 1), stop);
    });
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, inner, 8);
    y += 8 + LINE_HEIGHT / 2;
    ctx.fillStyle = color;
    ctx.fillText(String(Number(range[0].toPrecision(4))), x, y);
    ctx.textAlign = "right";
    ctx.fillText(String(Number(range[1].toPrecision(4))), x + inner, y);
    ctx.textAlign = "left";
  }

  return await new Promise((resolve, reject) => {
    picture.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error(`Failed to create a picture of ${picture.width}x${picture.height}`));
      }
    }, "image/png");
  });
}
