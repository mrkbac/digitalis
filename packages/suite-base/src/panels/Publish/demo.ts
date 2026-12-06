// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import type { PublishConfig } from "./types";

const config: PublishConfig = {
  topicName: WORLD.say,
  datatype: "std_msgs/String",
  advancedView: true,
  value: JSON.stringify({ data: "Docking now" }, undefined, 2),
};

const demo: PanelDemo = {
  caption: "The demo robot's connection accepts messages; nothing leaves this page.",
  fixture: worldFixture(),
  config,
};
export default demo;
