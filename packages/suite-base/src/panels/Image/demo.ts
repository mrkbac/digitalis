// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";
import { PointsAnnotationType } from "@foxglove/schemas";
import type { ImageAnnotations, RawImage } from "@foxglove/schemas";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { RendererConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { DEMO_DETECTIONS_TOPIC, DEMO_IMAGE_TOPIC } from "./docs";

const WIDTH = 64;
const HEIGHT = 48;
const STAMP = fromSec(0);

/** Two boxes on a sky-to-ground gradient: [x, y, width, height, r, g, b]. */
const OBJECTS = [
  [10, 22, 12, 16, 200, 60, 40],
  [38, 16, 16, 22, 40, 110, 200],
] as const;

function image(): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 3;
      const object = OBJECTS.find(
        ([ox, oy, w, h]) => x >= ox && x < ox + w && y >= oy && y < oy + h,
      );
      const sky = y < HEIGHT / 2;
      const shade = Math.round((y / HEIGHT) * 80);
      data[i] = object?.[4] ?? (sky ? 120 + shade : 70 + shade);
      data[i + 1] = object?.[5] ?? (sky ? 170 + shade : 90 + shade);
      data[i + 2] = object?.[6] ?? (sky ? 230 : 50);
    }
  }
  return data;
}

const color = { r: 0.2, g: 1, b: 0.3, a: 1 };

const detections: Partial<ImageAnnotations> = {
  points: OBJECTS.map(([x, y, w, h]) => ({
    timestamp: STAMP,
    type: PointsAnnotationType.LINE_LOOP,
    points: [
      { x: x - 1, y: y - 1 },
      { x: x + w, y: y - 1 },
      { x: x + w, y: y + h },
      { x: x - 1, y: y + h },
    ],
    outline_color: color,
    outline_colors: [],
    fill_color: { r: 0, g: 0, b: 0, a: 0 },
    thickness: 1,
  })),
  texts: OBJECTS.map(([x, y], index) => ({
    timestamp: STAMP,
    position: { x: x - 1, y: y - 2 },
    text: index === 0 ? "box 0.92" : "box 0.87",
    font_size: 4,
    text_color: { r: 0, g: 0, b: 0, a: 1 },
    background_color: color,
  })),
};

const camera: MessageEvent<Partial<RawImage>> = {
  topic: DEMO_IMAGE_TOPIC,
  schemaName: "foxglove.RawImage",
  receiveTime: STAMP,
  sizeInBytes: 0,
  message: {
    timestamp: STAMP,
    frame_id: "camera",
    width: WIDTH,
    height: HEIGHT,
    step: WIDTH * 3,
    encoding: "rgb8",
    data: image(),
  },
};

const annotations: MessageEvent<Partial<ImageAnnotations>> = {
  topic: DEMO_DETECTIONS_TOPIC,
  schemaName: "foxglove.ImageAnnotations",
  receiveTime: STAMP,
  sizeInBytes: 0,
  message: detections,
};

const config: Partial<RendererConfig> = {
  imageMode: { imageTopic: DEMO_IMAGE_TOPIC },
};

const demo: PanelDemo = {
  caption: "Sample data: one small camera image with two detected boxes.",
  fixture: {
    topics: [
      { name: DEMO_IMAGE_TOPIC, schemaName: "foxglove.RawImage" },
      { name: DEMO_DETECTIONS_TOPIC, schemaName: "foxglove.ImageAnnotations" },
    ],
    frame: {
      [DEMO_IMAGE_TOPIC]: [camera],
      [DEMO_DETECTIONS_TOPIC]: [annotations],
    },
    activeData: {
      startTime: STAMP,
      endTime: STAMP,
      currentTime: STAMP,
      isPlaying: false,
    },
  },
  config,
};
export default demo;
