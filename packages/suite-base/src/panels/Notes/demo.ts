// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import type { NotesConfig } from "./types";

const config: NotesConfig = {
  text: [
    "# Test run 12",
    "",
    "Drive the **north loop** twice, then dock.",
    "",
    "- [x] Check battery",
    "- [x] Clear the test area",
    "- [ ] Record the second loop",
    "- [ ] Dock and stop the recording",
  ].join("\n"),
};

const demo: PanelDemo = {
  caption: "Sample note: a checklist for a test run.",
  fixture: {},
  config,
};
export default demo;
