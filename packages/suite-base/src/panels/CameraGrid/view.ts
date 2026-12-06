// SPDX-License-Identifier: MPL-2.0

import { MAX_IMAGE_ZOOM, MIN_IMAGE_ZOOM } from "@digitalis/suite-base/panels/ThreeDeeRender/camera";

import { TileConfig } from "./types";

/**
 * Zoom and pan of a tile. The center is normalized to the displayed (rotated) image, so one view
 * shows the same region on tiles with different resolutions, which is what "Link zoom" relies on.
 */
export type View = {
  /** Multiplier on top of the tile's fit/fill scale, in [MIN_IMAGE_ZOOM, MAX_IMAGE_ZOOM]. */
  zoom: number;
  /** Displayed-image point (0..1) shown at the center of the tile. */
  centerX: number;
  centerY: number;
};

export const DEFAULT_VIEW: Readonly<View> = { zoom: 1, centerX: 0.5, centerY: 0.5 };

/** Image pixel -> canvas pixel transform, in the argument order of `ctx.setTransform`. */
export type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };

/** What zooming and panning need to know about how a tile is currently drawn. */
export type Geometry = {
  canvasWidth: number;
  canvasHeight: number;
  /** Image size after rotation. */
  displayWidth: number;
  displayHeight: number;
  /** Canvas pixels per image pixel, including zoom. */
  scale: number;
};

type Orientation = Pick<TileConfig, "fit" | "rotation" | "flipHorizontal" | "flipVertical">;

const COS = [1, 0, -1, 0];
const SIN = [0, 1, 0, -1];

/**
 * Fills `out` and `geometry` (reused, so drawing allocates nothing) with the transform that draws
 * an `imageWidth` x `imageHeight` image into the canvas.
 */
export function computeTransform(
  out: Matrix,
  geometry: Geometry,
  canvasWidth: number,
  canvasHeight: number,
  imageWidth: number,
  imageHeight: number,
  config: Orientation,
  view: Readonly<View>,
): void {
  const turn = config.rotation / 90;
  const quarterTurn = turn % 2 === 1;
  const displayWidth = quarterTurn ? imageHeight : imageWidth;
  const displayHeight = quarterTurn ? imageWidth : imageHeight;
  const fitScale = (config.fit === "fill" ? Math.max : Math.min)(
    canvasWidth / displayWidth,
    canvasHeight / displayHeight,
  );
  const scale = fitScale * view.zoom;
  const cos = COS[turn] ?? 1;
  const sin = SIN[turn] ?? 0;
  const flipX = config.flipHorizontal ? -1 : 1;
  const flipY = config.flipVertical ? -1 : 1;
  // Image center -> flip -> rotate -> scale -> put the view center at the canvas center.
  out.a = scale * cos * flipX;
  out.b = scale * sin * flipX;
  out.c = -scale * sin * flipY;
  out.d = scale * cos * flipY;
  const centerX = canvasWidth / 2 - (view.centerX - 0.5) * displayWidth * scale;
  const centerY = canvasHeight / 2 - (view.centerY - 0.5) * displayHeight * scale;
  out.e = centerX - (out.a * imageWidth + out.c * imageHeight) / 2;
  out.f = centerY - (out.b * imageWidth + out.d * imageHeight) / 2;

  geometry.canvasWidth = canvasWidth;
  geometry.canvasHeight = canvasHeight;
  geometry.displayWidth = displayWidth;
  geometry.displayHeight = displayHeight;
  geometry.scale = scale;
}

/** Zooms by `factor`, keeping the image point under canvas pixel (`x`, `y`) in place, like the Image panel. */
export function zoomAt(
  view: Readonly<View>,
  factor: number,
  x: number,
  y: number,
  geometry: Readonly<Geometry>,
): View {
  const zoom = Math.min(MAX_IMAGE_ZOOM, Math.max(MIN_IMAGE_ZOOM, view.zoom * factor));
  const { canvasWidth, canvasHeight, displayWidth, displayHeight, scale } = geometry;
  const newScale = (scale / view.zoom) * zoom;
  const offsetX = x - canvasWidth / 2;
  const offsetY = y - canvasHeight / 2;
  const pointX = view.centerX + offsetX / (scale * displayWidth);
  const pointY = view.centerY + offsetY / (scale * displayHeight);
  return {
    zoom,
    centerX: pointX - offsetX / (newScale * displayWidth),
    centerY: pointY - offsetY / (newScale * displayHeight),
  };
}

/** Moves the image by (`dx`, `dy`) canvas pixels at any zoom, like the Image panel. */
export function panBy(
  view: Readonly<View>,
  dx: number,
  dy: number,
  geometry: Readonly<Geometry>,
): View {
  return {
    zoom: view.zoom,
    centerX: view.centerX - dx / (geometry.scale * geometry.displayWidth),
    centerY: view.centerY - dy / (geometry.scale * geometry.displayHeight),
  };
}

export function isDefaultView(view: Readonly<View>): boolean {
  return view.zoom === 1 && view.centerX === 0.5 && view.centerY === 0.5;
}
