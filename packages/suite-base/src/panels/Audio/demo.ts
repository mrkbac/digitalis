// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

const demo: PanelDemo = {
  caption:
    "The demo robot's microphone: press play to hear the three beeps of its turning alarm at 2 s.",
  data: world({ at: 0 }),
  config: {},
};
export default demo;
