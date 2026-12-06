// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { TOPIC_HEALTH_BUTTONS } from "./buttons";
import { DEFAULT_CONFIG } from "./health";
import { buildSettingsTree } from "./settings";

const docs: PanelDocs = {
  intro:
    "Check every topic's rate against what you expect and spot slow or stale topics at a glance.",
  buttons: Object.values(TOPIC_HEALTH_BUTTONS),
  settings: (config) => buildSettingsTree({ ...DEFAULT_CONFIG, ...config }),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Find slow or stale topics",
      intro: "See which sensors or nodes fall behind.",
      steps: [
        "Click the **Slow** or **Stale** chip above the table.",
        "Turn on **Problems first** to keep them at the top.",
      ],
    },
    {
      title: "Set the rate a topic must reach",
      intro: "Without one, a topic is held to its highest steady rate so far.",
      steps: [
        "Type the rate in the topic's **Expected** cell, e.g. `10`.",
        "Type `0` to stop monitoring a topic.",
        "Clear the cell to learn the rate from the data again.",
      ],
    },
    {
      title: "Measure jitter and gaps",
      intro: "Find topics that arrive unevenly or pause.",
      steps: [
        "Click **Detailed statistics** in the topic's row.",
        "Read **Jitter**, **Max gap** and **Bandwidth**.",
      ],
    },
  ],
  sections: [
    {
      title: "Table",
      items: [
        [
          "Stale",
          "No message for five expected periods (at least one second), unless a topic override sets another time.",
        ],
        [
          "Not measured",
          "No rate is known for the topic; enable detailed statistics to measure it.",
        ],
      ],
    },
  ],
};

export default docs;
