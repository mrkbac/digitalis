// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import type { Config } from "./types";

// rosgraph_msgs/Log DEBUG: show everything.
const config: Partial<Config> = { searchTerms: [], minLogLevel: 1 };

const demo: PanelDemo = {
  caption:
    "The demo robot's 40 s of logs: lidar timeouts, a lost rear camera, a low battery and docking.",
  fixture: worldFixture(),
  config,
};
export default demo;
