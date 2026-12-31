// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { buildSettingsTree, defaultConfig } from "./settings";

const docs: PanelDocs = {
  intro: "Set a numeric layout variable with a slider.",
  settings: (config) => buildSettingsTree({ ...defaultConfig, ...config }),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Step through an array with a slider",
      intro: "Pick which element other panels show.",
      steps: [
        "Set **Variable name**, e.g. `index`.",
        "Set **Min**, **Max** and **Step** to the index range.",
        "Use `$index` in another panel's path, e.g. `/scan.ranges[$index]`.",
      ],
    },
    {
      title: "Control a setting of many topics",
      intro: "Drag one slider instead of editing every setting.",
      steps: [
        "Set **Variable name**, e.g. `decay`.",
        "Type `$decay` in a number setting of another panel.",
        "Move the slider.",
      ],
    },
    {
      title: "Switch a filter live",
      intro: "Pick which array items match without editing paths.",
      steps: [
        "Set **Variable name**, e.g. `level`.",
        "Use it in a filter, e.g. `/diagnostics.status[:]{level==$level}`.",
        "Move the slider to change which items match.",
      ],
    },
  ],
};

export default docs;
