// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import type { Config } from "./config";

// Framed on the track: it spans only a few meters.
const config: Partial<Config> = { center: { lat: 33.96374, lon: -117.34669 }, zoomLevel: 20 };

const demo: PanelDemo = {
  caption: "The demo robot's GPS track: out of one orchard row and into the next.",
  data: world(),
  config,
};
export default demo;
