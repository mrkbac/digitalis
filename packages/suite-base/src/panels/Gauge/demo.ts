// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import { DEMO_BATTERY } from "./docs";
import type { GaugeConfig } from "./types";

const config: Partial<GaugeConfig> = { path: DEMO_BATTERY, minValue: 0, maxValue: 1 };

const demo: PanelDemo = {
  caption: "The demo robot's battery, below 20 % by the end of its turn between two rows.",
  data: world(),
  config,
};
export default demo;
