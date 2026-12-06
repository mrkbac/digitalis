// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { DEMO_CAMERAS } from "./docs";
import { makeTile, type CameraGridConfig } from "./types";

const config: Partial<CameraGridConfig> = { tiles: DEMO_CAMERAS.map(makeTile) };

const demo: PanelDemo = {
  caption:
    "The demo robot's four cameras on its dock. The rear one is mounted upside down and stopped at 25 s.",
  fixture: worldFixture({
    show: DEMO_CAMERAS,
    // ponytail: the mock player doesn't backfill when the grid then subscribes to the detections
    // it found, so its images would vanish. Show them again once demos play a recording.
    hide: [WORLD.detections],
  }),
  config,
};
export default demo;
