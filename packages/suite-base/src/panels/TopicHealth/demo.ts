// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import type { TopicHealthConfig } from "./health";

const config: Partial<TopicHealthConfig> = {
  topics: { [WORLD.lidar]: { expectedHz: 2 }, [WORLD.rearCamera]: { expectedHz: 1 } },
};

const demo: PanelDemo = {
  caption: "The demo robot's 40 s of sensors: the lidar drops out, the rear camera and GPS stop.",
  // A recording: rates and ages count against its timeline.
  fixture: { ...worldFixture(), capabilities: [PLAYER_CAPABILITIES.playbackControl] },
  config,
};
export default demo;
