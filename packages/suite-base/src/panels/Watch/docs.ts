// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { WATCH_BUTTONS } from "./buttons";
import { DEFAULT_CONFIG, newRow, type WatchConfig, type WatchRow } from "./config";
import { buildSettingsTree } from "./settings";

// Paths into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.odom;
export const DEMO_SPEED = `${DEMO_TOPIC}.twist.twist.linear.x`;
export const DEMO_POSITION = `${DEMO_TOPIC}.pose.pose.position`;

/** The demo's speed row, in km/h. */
export const DEMO_SPEED_KMH: WatchRow = {
  id: "speed-kmh",
  path: `${DEMO_SPEED}.@mul(3.6)`,
  label: "Speed",
  unit: "km/h",
  precision: 1,
};

const docs: PanelDocs = {
  intro: "Watch many values side by side, each with its age, a sparkline and change highlighting.",
  buttons: Object.values(WATCH_BUTTONS),
  // Without a config, one example row, so the per-row fields are listed too.
  settings: (config) =>
    buildSettingsTree(
      config ? { ...DEFAULT_CONFIG, ...config } : { ...DEFAULT_CONFIG, rows: [newRow("Value")] },
      new Map(),
      sharedI18nObject.getFixedT(null, "watch"),
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Watch a few values",
      intro: "Keep the numbers you care about in one place.",
      steps: [
        "Type a path in **Add message path…**, e.g. `/odom.twist.twist.linear.x`.",
        "Click **Add**.",
        "Or paste several paths, one per line.",
        "Or drop fields from the topic list onto the panel.",
      ],
    },
    {
      title: "Show a value in other units",
      intro: "Read speed in km/h instead of m/s.",
      steps: [
        "Add a math modifier to the path, e.g. `.@mul(3.6)`.",
        "Set **Unit** to `km/h`.",
        "Set **Decimals** to `1`.",
        "Set **Label** to a short name.",
      ],
      demo: { rows: [DEMO_SPEED_KMH] } satisfies Partial<WatchConfig>,
    },
    {
      title: "Spot values that stopped updating",
      intro: "Stale values are dimmed and marked.",
      steps: [
        "Open **Settings › General**.",
        "Set **Stale after (s)** to the longest normal gap between messages.",
        "Override it for one row in that row's settings.",
      ],
    },
    {
      title: "Look inside a whole message",
      intro: "A path to a message shows its fields as a tree.",
      steps: [
        "Add a path to a message, e.g. `/odom.pose.pose.position`.",
        "Click **Expand** on the row.",
        "Click **Add as row** on a field to watch it on its own.",
      ],
      demo: {
        rows: [DEMO_SPEED_KMH, { id: "position", path: DEMO_POSITION }],
      } satisfies Partial<WatchConfig>,
    },
  ],
};

export default docs;
