// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { DELTA_OVERLAY_BUTTONS } from "@digitalis/suite-base/panels/shared/deltaOverlayButtons";

import { STATE_TRANSITIONS_BUTTONS } from "./buttons";
import { buildSettingsTree, defaultConfig } from "./settings";

const docs: PanelDocs = {
  intro: "Shows how states or modes change over time, as colored bars or one lane per state.",
  buttons: [...Object.values(STATE_TRANSITIONS_BUTTONS), ...Object.values(DELTA_OVERLAY_BUTTONS)],
  settings: (config) => {
    const merged = { ...defaultConfig, ...config };
    return buildSettingsTree(
      merged,
      merged.paths.map((path) => ({ path, isArray: false })),
      sharedI18nObject.getFixedT(null, "stateTransitions"),
    );
  },
  tasks: [
    {
      title: "Show how a state changes",
      intro: "Each distinct value gets its own color.",
      steps: [
        "Open **Settings › Series**.",
        "Set **Message path** to a state field, e.g. `/robot/state.mode`.",
        "Click **Add series** to show more states below it.",
      ],
    },
    {
      title: "Give each state its own lane",
      intro: "A step line shows the order of states and how long each lasted.",
      steps: ["Set **Display** to **Step**."],
    },
    {
      title: "Find when a condition holds",
      intro: "The series shows when the condition is true, and the toolbar counts matches.",
      steps: [
        "Set **Message path** to a value, e.g. `/robot/state.battery`.",
        'Set **Condition**, e.g. `< 0.3` or `== "ERROR"`.',
        "Click **Next match** to jump to each time it became true.",
      ],
    },
    {
      title: "Measure how long a state lasted",
      intro: "See the time between two changes.",
      steps: [
        "Click **Measure delta** in the toolbar.",
        "Place the **P1** and **P2** markers at two changes on the chart.",
      ],
    },
  ],
};
export default docs;
