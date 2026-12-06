// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import type { TeleopConfig } from "./types";

const config: Partial<TeleopConfig> = { topic: WORLD.cmdVel };

const demo: PanelDemo = {
  caption: "The demo robot's connection accepts commands; nothing leaves this page.",
  fixture: worldFixture(),
  config,
};
export default demo;
