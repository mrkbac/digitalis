// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { LOG_BUTTONS } from "./buttons";
import { SUPPORTED_DATATYPES } from "./conversion";
import { buildSettingsTree, defaultConfig } from "./settings";
import { Config, LogLevel } from "./types";

// Names in the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.rosout;
export const DEMO_NOISY_NODE = "/camera_driver";

const docs: PanelDocs = {
  intro: "Shows log messages from all log topics, synced to the playhead.",
  schemas: SUPPORTED_DATATYPES,
  buttons: Object.values(LOG_BUTTONS),
  settings: (config) => {
    const merged: Config = { ...defaultConfig, ...config };
    // Namespaces are listed from the loaded messages; configured ones show up too, as in the panel.
    const names = Object.keys(merged.nameFilter ?? {});
    return buildSettingsTree(merged, [], names, sharedI18nObject.getFixedT(null, "log"));
  },
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Find the warnings and errors",
      intro: "Skip the noise and step through what went wrong.",
      steps: [
        "Set **Log level** to **>= WARN**.",
        "Click **Next warning or error** to jump to the next one.",
        "Or click a mark on the severity strip to seek there.",
      ],
      demo: { minLogLevel: LogLevel.WARN } satisfies Partial<Config>,
    },
    {
      title: "Search the messages",
      intro: "Keep only rows whose message or node name has a term.",
      steps: [
        "Type a term in the search box, e.g. `timeout`.",
        "Start a term with `-` to hide its rows, e.g. `-heartbeat`.",
        "Click **Use regular expression** to match patterns like `lost|timeout`.",
      ],
      demo: { searchTerms: ["timeout"] } satisfies Partial<Config>,
    },
    {
      title: "Hide a noisy node",
      intro: "Hides every message of one chatty node.",
      steps: [
        "Open **Settings › Namespaces**.",
        "Turn off the node's visibility, e.g. `/camera_driver`.",
      ],
      demo: { nameFilter: { [DEMO_NOISY_NODE]: { visible: false } } } satisfies Partial<Config>,
    },
  ],
};

export default docs;
