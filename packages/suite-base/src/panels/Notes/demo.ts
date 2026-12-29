// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import type { NotesConfig } from "./types";

const config: NotesConfig = {
  markdown: [
    "# Test run 12",
    "",
    "Drive **row 3**, then turn into row 4.",
    "",
    "- [x] Check battery",
    "- [x] Clear the row end",
    "- [ ] Find out why the multispectral camera stops",
    "- [ ] Charge before the next run",
  ].join("\n"),
};

const demo: PanelDemo = {
  caption: "A note for the demo robot's test run: a checklist.",
  data: {},
  config,
};
export default demo;
