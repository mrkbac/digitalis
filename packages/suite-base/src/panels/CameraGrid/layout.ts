// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Topic } from "@digitalis/suite";
import {
  COMPRESSED_IMAGE_DATATYPES as FOXGLOVE_COMPRESSED_IMAGE_DATATYPES,
  COMPRESSED_VIDEO_DATATYPES,
  RAW_IMAGE_DATATYPES as FOXGLOVE_RAW_IMAGE_DATATYPES,
} from "@digitalis/suite-base/panels/ThreeDeeRender/foxglove";
import {
  COMPRESSED_IMAGE_DATATYPES as ROS_COMPRESSED_IMAGE_DATATYPES,
  IMAGE_DATATYPES as ROS_IMAGE_DATATYPES,
} from "@digitalis/suite-base/panels/ThreeDeeRender/ros";

export type ImageKind =
  | "raw-ros"
  | "raw-foxglove"
  | "compressed-ros"
  | "compressed-foxglove"
  | "video";

const IMAGE_KINDS: readonly (readonly [ReadonlySet<string>, ImageKind])[] = [
  [ROS_IMAGE_DATATYPES, "raw-ros"],
  [FOXGLOVE_RAW_IMAGE_DATATYPES, "raw-foxglove"],
  [ROS_COMPRESSED_IMAGE_DATATYPES, "compressed-ros"],
  [FOXGLOVE_COMPRESSED_IMAGE_DATATYPES, "compressed-foxglove"],
  [COMPRESSED_VIDEO_DATATYPES, "video"],
];

/** Every image schema the grid shows. */
export const IMAGE_SCHEMAS: readonly string[] = IMAGE_KINDS.flatMap(([schemas]) => [...schemas]);

export function imageKind(schemaName: string): ImageKind | undefined {
  return IMAGE_KINDS.find(([schemas]) => schemas.has(schemaName))?.[1];
}

/** Raw images cost far more bandwidth than compressed ones, so they are never added automatically. */
export function isRawImage(schemaName: string): boolean {
  const kind = imageKind(schemaName);
  return kind === "raw-ros" || kind === "raw-foxglove";
}

/** Names of all topics carrying a supported image schema, sorted by name so the order is stable. */
export function imageTopicNames(
  topics: readonly Topic[] | undefined,
  { includeRaw = true }: { includeRaw?: boolean } = {},
): string[] {
  return (topics ?? [])
    .filter(
      (topic) =>
        imageKind(topic.schemaName) != undefined && (includeRaw || !isRawImage(topic.schemaName)),
    )
    .map((topic) => topic.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * How much smaller the images may get for a layout that follows the panel's shape: on a portrait
 * panel (a phone held upright) the tiles stack in fewer columns, on a landscape one they spread
 * over more, as long as each image keeps at least this share of the largest possible area.
 */
const SHAPE_PREFERENCE = 0.85;

/** Size of each of `count` images of the given aspect ratio in `columns` columns of the area. */
function imageSize(
  count: number,
  columns: number,
  width: number,
  height: number,
  aspect: number,
): { width: number; height: number } {
  const rows = Math.ceil(count / columns);
  const imageWidth = Math.min(width / columns, (height / rows) * aspect);
  return { width: imageWidth, height: imageWidth / aspect };
}

/**
 * Picks the column count for `count` images of the given aspect ratio (width / height) letterboxed
 * into a `width` x `height` area split into `columns` x ceil(count / columns) cells. The images get
 * as large as possible, except that a layout following the panel's shape wins when its images are
 * nearly as large (see SHAPE_PREFERENCE): a phone held upright stacks its cameras vertically.
 */
export function autoColumns(count: number, width: number, height: number, aspect: number): number {
  if (count <= 1 || width <= 0 || height <= 0) {
    return 1;
  }
  const areas: number[] = [];
  for (let columns = 1; columns <= count; columns++) {
    const size = imageSize(count, columns, width, height, aspect);
    areas.push(size.width * size.height);
  }
  const bestArea = Math.max(...areas);
  const candidates = areas
    .map((area, index) => ({ area, columns: index + 1 }))
    .filter(
      ({ area, columns }) =>
        area >= bestArea * SHAPE_PREFERENCE &&
        // A column that saves no row (4 tiles in 3 columns) only leaves cells empty
        (columns === 1 || Math.ceil(count / (columns - 1)) > Math.ceil(count / columns)),
    );
  const largest = candidates.find(({ area }) => area >= bestArea - 1e-6) ?? candidates[0];
  if (height > width) {
    return candidates[0]?.columns ?? 1;
  }
  if (width > height) {
    return candidates[candidates.length - 1]?.columns ?? 1;
  }
  // Square: the largest images, the fewer-columns layout on ties
  return largest?.columns ?? 1;
}

/**
 * Track sizes in CSS pixels that fit each cell to its image, so the leftover space gathers around
 * the grid instead of letterboxing every tile. `gap` is the space between tracks.
 */
export function fittedTracks(
  count: number,
  columns: number,
  width: number,
  height: number,
  aspect: number,
  gap: number,
): { columnWidth: number; rowHeight: number } | undefined {
  const rows = Math.ceil(count / columns);
  const innerWidth = width - gap * (columns - 1);
  const innerHeight = height - gap * (rows - 1);
  if (count < 1 || innerWidth <= 0 || innerHeight <= 0) {
    return undefined;
  }
  const size = imageSize(count, columns, innerWidth, innerHeight, aspect);
  const columnWidth = Math.floor(size.width);
  const rowHeight = Math.floor(size.height);
  // Too small to show: flexible tracks instead of zero-width tiles
  return columnWidth < 1 || rowHeight < 1 ? undefined : { columnWidth, rowHeight };
}
