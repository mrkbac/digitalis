// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { TABLE_BUTTONS } from "./buttons";

// Paths into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.diagnostics;
export const DEMO_PATH = `${DEMO_TOPIC}.status`;

const docs: PanelDocs = {
  intro: "Shows the latest message, or an array inside it, as a sortable table.",
  buttons: Object.values(TABLE_BUTTONS),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Show an array as a table",
      intro: "Each element becomes a row, each field a column.",
      steps: [
        "Type a path in the panel toolbar, e.g. `/diagnostics.status`.",
        "Or drop a field from the topic list onto the panel.",
      ],
    },
    {
      title: "Sort by a column",
      intro: "Bring the largest or most severe entries to the top of the page.",
      steps: [
        "Click a column header to sort the rows on this page by it.",
        "Click it again to reverse the order.",
      ],
    },
    {
      title: "Open nested values",
      intro: "Fields holding arrays or messages open as a sub-table.",
      steps: ["Click **Expand row** on a row with nested data."],
    },
  ],
  sections: [{ title: "Data", items: [["Rows per page", "10 by default; up to 50."]] }],
};
export default docs;
