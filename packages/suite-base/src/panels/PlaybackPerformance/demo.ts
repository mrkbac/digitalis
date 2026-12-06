// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

const demo: PanelDemo = {
  caption: "Live numbers of this page: nothing plays here, so the playback rows stay empty.",
  fixture: worldFixture(),
  config: {},
};
export default demo;
