// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import type { TransformTreeConfig } from "./types";

const config: Partial<TransformTreeConfig> = {};

const demo: PanelDemo = {
  caption:
    "The demo robot's transforms. Press play: odometry moves the base; the cameras, lidar and IMU are fixed to it.",
  // From the start: the panel builds its tree from the transforms it sees play, not a seek's.
  data: world({ at: 0 }),
  config,
};
export default demo;
