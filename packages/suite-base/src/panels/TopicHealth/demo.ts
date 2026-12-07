// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import type { TopicHealthConfig } from "./health";

const config: Partial<TopicHealthConfig> = {
  topics: {
    [WORLD.lidar]: { expectedHz: 5 },
    [WORLD.multispectralCamera]: { expectedHz: 5, deepStats: true },
  },
};

const demo: PanelDemo = {
  caption: "The demo robot's 18 s of sensors: the multispectral camera stops at 10 s.",
  data: world(),
  config,
};
export default demo;
