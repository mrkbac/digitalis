// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import type {
  DocumentedFields,
  DocumentedNodes,
} from "@digitalis/suite-base/panels/shared/documentedSettings";

import { DEFAULT_CONFIG } from "./constants";
import { ColorModeConfig, GaugeConfig } from "./types";
import { buildSettingsTree } from "./useSettingsTree";

// Paths into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_BATTERY = `${WORLD.battery}.percentage`;
export const DEMO_ROLL = `${WORLD.tilt}.roll`;

/** Fields of the config plus the ones shown only in other display and color modes. */
function allFields(config: Partial<GaugeConfig> = {}): DocumentedNodes {
  const t = sharedI18nObject.getFixedT(null, "gauge");
  const fields = (patch: Partial<GaugeConfig>): DocumentedFields | undefined =>
    buildSettingsTree({ config: { ...DEFAULT_CONFIG, ...config, ...patch }, error: undefined }, t)
      .general.fields;
  const own = fields({});
  return {
    general: {
      fields: {
        // First for the order, last so shared fields keep the config's own values.
        ...own,
        ...fields({ colorMode: ColorModeConfig.GRADIENT, displayMode: "arc" }),
        ...fields({ displayMode: "roll" }),
        ...own,
      },
    },
  };
}

const docs: PanelDocs = {
  intro: "Shows one number as an arc gauge, a slider between limits, or a tilt inclinometer.",
  settings: (config) => allFields(config),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Show a value as a gauge",
      intro: "See a level, like battery charge, at a glance.",
      steps: [
        "Set **Message path** to a number, e.g. `/battery.percentage`.",
        "Set **Min** and **Max** to its range.",
      ],
    },
    {
      title: "Show where a value sits between limits",
      intro: "A slider marks values below min or above max.",
      steps: ["Set **Display mode** to **Slider**."],
      demo: { displayMode: "slider" } satisfies Partial<GaugeConfig>,
    },
    {
      title: "Show a tilt angle",
      intro: "Watch roll or pitch against warning and critical angles.",
      steps: [
        "Set **Display mode** to **Roll** or **Pitch**.",
        "Set **Message path** to the angle, e.g. `/imu/tilt.roll`.",
        "Set **Input angle unit** to match the data.",
        "Set **Warning angle (°)** and **Critical angle (°)**.",
      ],
      demo: { displayMode: "roll", path: DEMO_ROLL } satisfies Partial<GaugeConfig>,
    },
    {
      title: "Pick your own colors",
      intro: "Match the arc to your meaning of good and bad.",
      steps: [
        "Set **Color mode** to **Gradient**.",
        "Pick the start and end colors in **Gradient**.",
        "Turn on **Reverse** to run colors from max to min.",
      ],
      demo: {
        colorMode: ColorModeConfig.GRADIENT,
        gradient: ["#2f80ed", "#eb5757"],
      } satisfies Partial<GaugeConfig>,
    },
  ],
};
export default docs;
