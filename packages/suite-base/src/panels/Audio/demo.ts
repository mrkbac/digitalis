// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

const demo: PanelDemo = {
  caption:
    "The demo robot's microphone: the three beeps of its docking alarm. Nothing plays here, so the waveform stays empty.",
  data: world(),
  config: {},
};
export default demo;
