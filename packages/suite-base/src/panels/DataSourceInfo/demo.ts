// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

const demo: PanelDemo = {
  caption: "The demo robot's 40 s recording: its topics and message counts.",
  // A recording: rates and ages count against its timeline.
  fixture: { ...worldFixture(), capabilities: [PLAYER_CAPABILITIES.playbackControl] },
  config: {},
};
export default demo;
