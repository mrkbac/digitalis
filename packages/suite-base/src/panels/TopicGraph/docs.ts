// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { TOPIC_GRAPH_BUTTONS } from "./buttons";

const docs: PanelDocs = {
  intro: "Draws the live graph of nodes and the topics and services connecting them.",
  buttons: Object.values(TOPIC_GRAPH_BUTTONS),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Find topics nobody listens to",
      intro: "Catches a misspelled topic name or a node that never started.",
      steps: ["Click **Topics**.", "Select **Disconnected published topics**."],
    },
    {
      title: "Find topics nobody publishes",
      intro: "Shows what a node waits for that never arrives.",
      steps: ["Click **Topics**.", "Select **Disconnected subscribed topics**."],
    },
    {
      title: "See which nodes talk to each other",
      intro: "A compact overview of a large system.",
      steps: ["Click **Topics**.", "Select **No topics**."],
    },
  ],
  sections: [
    {
      title: "Data",
      items: [
        ["Live sources", "Needs a live connection that reports which nodes publish and subscribe."],
        [
          "View",
          "The graph refits as it changes, until you move the view yourself; then the view stays put.",
        ],
      ],
    },
  ],
};

export default docs;
