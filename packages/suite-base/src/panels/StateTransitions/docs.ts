// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { DELTA_OVERLAY_BUTTONS } from "@digitalis/suite-base/panels/shared/deltaOverlayButtons";

import { STATE_TRANSITIONS_BUTTONS } from "./buttons";
import { buildSettingsTree, defaultConfig } from "./settings";
import type { StateTransitionConfig, StateTransitionPath } from "./types";

// Paths into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.state;
export const DEMO_MODE = `${DEMO_TOPIC}.mode`;
const DEMO_BATTERY = `${DEMO_TOPIC}.battery`;

const series = (value: string, extra: Partial<StateTransitionPath> = {}): StateTransitionPath => ({
  value,
  timestampMethod: "receiveTime",
  ...extra,
});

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
  demo: async () => await import("./demo"),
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
      demo: {
        paths: [series(DEMO_MODE, { display: "step" })],
      } satisfies Partial<StateTransitionConfig>,
    },
    {
      title: "Find when a condition holds",
      intro: "The series shows when the condition is true, and the toolbar counts matches.",
      steps: [
        "Set **Message path** to a value, e.g. `/robot/state.battery`.",
        'Set **Condition**, e.g. `< 0.2` or `== "ERROR"`.',
        "Click **Next match** to jump to each time it became true.",
      ],
      demo: {
        paths: [
          series(DEMO_BATTERY, { condition: "< 0.2", label: "Battery low" }),
          series(DEMO_MODE),
        ],
      } satisfies Partial<StateTransitionConfig>,
    },
    {
      title: "Keep an eye on a state",
      intro: "On a live connection it shows what you missed while looking elsewhere.",
      steps: [
        "Click **Show on playback bar** next to a series.",
        "Point at the strip in the playback bar to see a state's name and duration.",
        "Click a state there to go to its start.",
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
