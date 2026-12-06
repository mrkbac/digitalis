// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import { DEMO_CAMERAS } from "./docs";
import { makeTile, type CameraGridConfig } from "./types";

const config: Partial<CameraGridConfig> = { tiles: DEMO_CAMERAS.map(makeTile) };

const demo: PanelDemo = {
  caption:
    "The demo robot's four cameras on its dock. The rear one is mounted upside down and stopped at 25 s.",
  data: world(),
  config,
};

export default demo;
