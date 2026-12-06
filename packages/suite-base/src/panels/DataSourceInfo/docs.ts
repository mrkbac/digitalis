// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { SOURCE_INFO_BUTTONS } from "./buttons";

const docs: PanelDocs = {
  intro:
    "Inspect the open recording or live source: topics, timing, files, channels, schemas and metadata.",
  buttons: Object.values(SOURCE_INFO_BUTTONS),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Find gaps in a recording",
      intro: "Spot where a sensor dropped out or a node stalled.",
      steps: [
        "Click the **Scan** button at the top.",
        "Sort by **Largest interval**.",
        "Click a topic's interval to seek to the gap.",
      ],
    },
    {
      title: "Find what fills a recording",
      intro: "See which topics to drop or compress before recording again.",
      steps: ["Sort by **Bytes / second** or **Size**.", "Check the activity bars for bursts."],
    },
    {
      title: "Check a topic's rate",
      intro: "Compare a sensor's real rate with its configured one.",
      steps: [
        "Type the topic in **Search topics or schemas…**.",
        "Click **Scan** at the top.",
        "Click the topic's name to show its details.",
        "Read **Median frequency** and **Timing jitter (σ)**.",
      ],
    },
    {
      title: "Compare two recordings",
      intro: "Find topics missing in one run, or with another schema or rate.",
      steps: [
        "Open **Compare recordings…** in the app menu.",
        "Add the other recording.",
        "Open the **Compare** tab here.",
        "Check **Only differences**.",
      ],
    },
  ],
  sections: [
    {
      title: "Topics & timing",
      items: [
        ["List / Tree", "Show topics flat or grouped by namespace with totals."],
        [
          "Rate basis",
          "Compute Hz over the recording span, the topic's active span or the median interval.",
        ],
      ],
    },
    {
      title: "Tabs",
      items: [
        ["File", "Writer, size, compression and indexing of each file."],
        ["Channels, Schemas, Metadata", "Raw details stored in the file."],
      ],
    },
  ],
};

export default docs;
