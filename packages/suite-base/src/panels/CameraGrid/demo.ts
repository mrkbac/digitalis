// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { DEMO_CAMERAS } from "./docs";
import { makeTile, type CameraGridConfig } from "./types";

// Picked per tile: the automatic match would give every /cam/* camera the front one's detections.
const config: Partial<CameraGridConfig> = {
  tiles: DEMO_CAMERAS.map((topic) => ({
    ...makeTile(topic),
    annotationTopics: topic === WORLD.frontCamera ? [WORLD.annotations] : [],
  })),
};

const demo: PanelDemo = {
  caption:
    "The demo robot's four cameras, turning at the end of an orchard row. The thermal one is mounted upside down.",
  data: world({ at: 8 }),
  config,
};

export default demo;
