// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { INDICATOR_BUTTONS } from "./buttons";
import { DEFAULT_CONFIG } from "./constants";
import { buildSettingsTree } from "./settings";
import type { IndicatorConfig, IndicatorRule } from "./types";

// Path into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_PATH = `${WORLD.battery}.percentage`;

/** Low charge first: the first matching rule wins. */
export const DEMO_RULES: IndicatorRule[] = [
  { operator: "<", rawValue: "0.2", color: "#eb5757", label: "Low" },
  { operator: "<", rawValue: "0.5", color: "#f2c94c", label: "Half" },
];

const docs: PanelDocs = {
  intro: "Shows a colored light and label chosen by rules on one value, with optional alerts.",
  buttons: Object.values(INDICATOR_BUTTONS),
  // Without a config, the example rule gets an alert, so its alert fields are listed too.
  settings: (config) =>
    buildSettingsTree(
      config
        ? { ...DEFAULT_CONFIG, ...config }
        : {
            ...DEFAULT_CONFIG,
            rules: DEFAULT_CONFIG.rules.map((rule) => ({
              ...rule,
              alertSound: "beep" as const,
              alertClip: true,
            })),
          },
      undefined,
      "default",
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Show a status as a colored light",
      intro: "Turn a value into a light that reads at a glance.",
      steps: [
        "Set **Message path** to the value, e.g. `/battery.percentage`.",
        "In the first rule, set **Comparison** and **Compare with**, e.g. less than `0.2`.",
        "Set **Color** and **Label** for when it matches.",
        "Under **Otherwise**, set the color and label for all other values.",
      ],
    },
    {
      title: "Show several levels",
      intro: "Rules are checked top to bottom; the first match wins.",
      steps: [
        "Open **Settings › Rules (first matching rule wins)**.",
        "Click **Add rule** for each level.",
        "Put the strictest rule first, e.g. `< 0.2` above `< 0.5`.",
      ],
      demo: { rules: DEMO_RULES } satisfies Partial<IndicatorConfig>,
    },
    {
      title: "Color the whole panel",
      intro: "Make a status visible from across the room.",
      steps: ["Set **Style** to **Background**."],
      demo: { style: "background" } satisfies Partial<IndicatorConfig>,
    },
    {
      title: "Get an alert when a rule matches",
      intro: "Hear or see a change without watching the panel.",
      steps: [
        "Set **Alert sound** on the rule.",
        "Turn on **Notify** for a browser notification.",
        "Click **Send test alert** to try it.",
      ],
    },
    {
      title: "Stop where a value crosses a limit",
      intro: "Playback pauses at the message that made the rule match.",
      steps: [
        "Set the limit in a rule, e.g. less than `0.2`.",
        "Turn on **Pause playback** on the rule.",
        "Play the recording, or watch live data.",
        "Play again to go on to the next match.",
      ],
    },
    {
      title: "Keep a clip of every incident",
      intro: "Save the seconds around an alert while you are connected to a robot.",
      steps: [
        "Turn on **Keep clip** on the rule.",
        "Set **Seconds before** and **Seconds after**.",
        "Open **Live recordings** in the app menu to play, download or delete clips.",
      ],
    },
  ],
  sections: [
    {
      title: "Alerts",
      items: [
        ["No false alarms", "Alerts don't fire on load, after a seek, or after editing a rule."],
        [
          "Short peaks count",
          "Every message is checked, also ones between two screen updates. Playback at 10× speed or more skips some.",
        ],
        [
          "Behind another panel",
          "Alerts go on, up to a second later. On a phone, its topic is then received too.",
        ],
        ["Mute", "Silences sounds and notifications. **Pause playback** and **Keep clip** go on."],
        ["What a clip holds", "All topics that open panels show. Other topics aren't received."],
        ["Alerts while you look back", "They keep a clip as far as the Live history goes back."],
        ["Alerts close together", "They share one clip of up to 5 minutes."],
        [
          "Limits",
          "20 clips per connection. Browser storage keeps the newest 50, in up to a quarter of the disk budget. Pick a folder in **Live recordings** to keep more.",
        ],
      ],
    },
  ],
};
export default docs;
