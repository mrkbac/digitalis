// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { TAB_BUTTONS } from "./buttons";

const docs: PanelDocs = {
  intro: "Group panels into tabs, each holding its own split layout.",
  buttons: Object.values(TAB_BUTTONS),
  tasks: [
    {
      title: "Add a tab",
      intro: "Split a busy layout into views, e.g. `Sensors` and `Planning`.",
      steps: [
        "Click **New tab**.",
        "Pick a panel from the list shown in the tab.",
        "Rename the tab, e.g. to `Sensors`; **Keyboard and mouse** below lists how.",
      ],
    },
    {
      title: "Move a panel into a tab",
      intro: "Reuse panels you already set up.",
      steps: [
        "Drop the panel on a tab to add it to that tab's layout.",
        "Or drop it on the tab strip to make it a tab of its own.",
      ],
    },
  ],
  sections: [
    {
      title: "Tabs",
      items: [
        ["Switching", "Every tab stays loaded, so switching is instant."],
        ["Names", "Untitled tabs are named after the panels in them."],
      ],
    },
  ],
};

export default docs;
