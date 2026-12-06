// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { DEFAULT_CONFIG } from "./constants";
import { buildSettingsTree } from "./settings";
import type { PieChartConfig } from "./types";

// Path into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_PATH = `${WORLD.power}.watts`;

const docs: PanelDocs = {
  intro: "Shows the latest values of a numeric array as shares of a pie chart.",
  settings: (config) => buildSettingsTree({ ...DEFAULT_CONFIG, ...config }, 1),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Chart the shares of an array",
      intro: "Each element becomes one slice, as a percentage of the sum.",
      steps: [
        "Set **Message path** to a numeric array, e.g. `/power.watts`.",
        "Or drop an array field from the topic list onto the panel.",
      ],
    },
    {
      title: "Name the slices",
      intro: "Show what each element means instead of its index.",
      steps: [
        "Set **Legend 1** to the name of the first element.",
        "Name the other slices the same way.",
        "Use **Legend controls** to add or remove name fields.",
      ],
      demo: {
        legend1: "Drive",
        legend2: "Compute",
        legend3: "Sensors",
        legend4: "Lights",
      } satisfies Partial<PieChartConfig>,
    },
  ],
};
export default docs;
