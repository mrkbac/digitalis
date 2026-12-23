// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro:
    "Keyboard shortcuts for the whole app, and the command palette that finds everything else.",
  tasks: [
    {
      title: "Run a command",
      intro: "The command palette searches commands, topics, panels and layouts.",
      steps: [
        "Choose **Command palette…** in the app menu.",
        "Type what you want to do, e.g. `add plot`.",
        "Pick a result.",
      ],
    },
    {
      title: "See the shortcuts of your panels",
      steps: ["Choose **Keyboard shortcuts** in the app menu."],
    },
  ],
  sections: [
    {
      title: "Command palette",
      items: [
        ["/", "Searches topics, e.g. `/camera`."],
        ["@", "Searches the panels in the layout."],
        ["#", "Searches layouts."],
        ["A time", "Seeks there: `1:02`, or `+5s` from where you are."],
      ],
    },
  ],
};

export default docs;
