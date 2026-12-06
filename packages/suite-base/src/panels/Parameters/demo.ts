// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

const demo: PanelDemo = {
  caption: "The demo robot's parameters. Edits are accepted but the list doesn't change here.",
  fixture: worldFixture(),
  config: {},
};
export default demo;
