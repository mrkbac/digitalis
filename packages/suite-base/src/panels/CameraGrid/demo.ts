// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";
import type { RawImage } from "@foxglove/schemas";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { DEMO_CAMERAS, DEMO_UPSIDE_DOWN } from "./docs";
import { makeTile, type CameraGridConfig } from "./types";

const WIDTH = 64;
const HEIGHT = 48;
const STAMP = fromSec(0);

/** A sky-to-ground view with one colored box, placed differently per camera. */
function image(index: number, { upsideDown }: { upsideDown: boolean }): Uint8Array {
  const data = new Uint8Array(WIDTH * HEIGHT * 3);
  const boxX = 8 + index * 12;
  const color = [
    [200, 60, 40],
    [40, 110, 200],
    [230, 180, 40],
    [60, 170, 90],
  ][index % 4]!;
  for (let row = 0; row < HEIGHT; row++) {
    const y = upsideDown ? HEIGHT - 1 - row : row;
    for (let x = 0; x < WIDTH; x++) {
      const i = (row * WIDTH + x) * 3;
      const inBox = x >= boxX && x < boxX + 16 && y >= 20 && y < 38;
      const sky = y < HEIGHT / 2;
      const shade = Math.round((y / HEIGHT) * 80);
      data[i] = inBox ? color[0]! : sky ? 120 + shade : 70 + shade;
      data[i + 1] = inBox ? color[1]! : sky ? 170 + shade : 90 + shade;
      data[i + 2] = inBox ? color[2]! : sky ? 230 : 50;
    }
  }
  return data;
}

const camera = (topic: string, index: number): MessageEvent<Partial<RawImage>> => ({
  topic,
  schemaName: "foxglove.RawImage",
  receiveTime: STAMP,
  sizeInBytes: 0,
  message: {
    timestamp: STAMP,
    frame_id: topic.split("/")[2] ?? "camera",
    width: WIDTH,
    height: HEIGHT,
    step: WIDTH * 3,
    encoding: "rgb8",
    data: image(index, { upsideDown: topic === DEMO_UPSIDE_DOWN }),
  },
});

const config: Partial<CameraGridConfig> = {
  tiles: DEMO_CAMERAS.map(makeTile),
};

const demo: PanelDemo = {
  caption: "Sample data: four small cameras around a robot; the rear one is mounted upside down.",
  fixture: {
    topics: DEMO_CAMERAS.map((name) => ({ name, schemaName: "foxglove.RawImage" })),
    frame: Object.fromEntries(DEMO_CAMERAS.map((topic, index) => [topic, [camera(topic, index)]])),
    activeData: { startTime: STAMP, endTime: STAMP, currentTime: STAMP, isPlaying: false },
  },
  config,
};
export default demo;
