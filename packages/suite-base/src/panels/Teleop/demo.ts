// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import type { TeleopConfig } from "./types";

const config: Partial<TeleopConfig> = { topic: "/cmd_vel" };

const demo: PanelDemo = {
  caption: "A pretend connection that accepts commands; nothing leaves this page.",
  fixture: {
    capabilities: [PLAYER_CAPABILITIES.advertise],
    publish: () => {},
    setPublishers: () => {},
  },
  config,
};
export default demo;
