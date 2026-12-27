// SPDX-License-Identifier: MPL-2.0

export type Rotation = 0 | 90 | 180 | 270;

export type TileConfig = {
  topic: string;
  visible: boolean;
  /** "fit" letterboxes the whole image, "fill" crops it to cover the tile. */
  fit: "fit" | "fill";
  rotation: Rotation;
  flipHorizontal: boolean;
  flipVertical: boolean;
  /** Annotation topics drawn over the image; undefined uses the ones matched to `topic`. */
  annotationTopics?: string[];
};

export type CameraGridConfig = {
  tiles: TileConfig[];
  /** Fixed column count; undefined fits the panel (see autoColumns). */
  columns?: number;
  showLabels: boolean;
  showTimestamps: boolean;
  /** Show how much earlier or later each image is than the one of the camera pressed last. */
  showTimeDifferences: boolean;
  /** Zoom and pan all tiles together. */
  linkZoom: boolean;
  /** Only draw annotations stamped like the image, as the Image panel's "Sync annotations". */
  syncAnnotations: boolean;
};

export const DEFAULT_CONFIG: CameraGridConfig = {
  tiles: [],
  showLabels: true,
  showTimestamps: false,
  showTimeDifferences: false,
  linkZoom: false,
  syncAnnotations: false,
};

export function makeTile(topic: string): TileConfig {
  return {
    topic,
    visible: true,
    fit: "fit",
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
  };
}
