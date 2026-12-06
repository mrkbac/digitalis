// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

const demo: PanelDemo = {
  caption:
    "The demo robot's microphone: the three beeps of its docking alarm. Nothing plays here, so the waveform stays empty.",
  fixture: worldFixture({ show: [WORLD.microphone] }),
  config: {},
};
export default demo;
