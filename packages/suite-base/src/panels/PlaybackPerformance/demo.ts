// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

const demo: PanelDemo = {
  caption: "Live numbers of this page: nothing plays here, so the playback rows stay empty.",
  data: world(),
  config: {},
};
export default demo;
