// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { DIAGNOSTIC_SUMMARY_BUTTONS } from "./buttons";
import { ALLOWED_DATATYPES, DEFAULT_CONFIG, LEVELS } from "./constants";
import type { DiagnosticSummaryConfig } from "./types";
import { buildSettingsTree } from "./utils/buildSettingsTree";
import { getDiagnosticId } from "./utils/util";

// Names in the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.diagnostics;
export const DEMO_BATTERY = { hardwareId: "power", name: "Battery" };

const docs: PanelDocs = {
  intro: "Lists every diagnostic check with its current level, worst first.",
  schemas: ALLOWED_DATATYPES,
  buttons: Object.values(DIAGNOSTIC_SUMMARY_BUTTONS),
  settings: (config) =>
    buildSettingsTree(
      { ...DEFAULT_CONFIG, ...config },
      { available: [], selected: [], subscribed: [] },
      sharedI18nObject.getFixedT(null, "diagnostics"),
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Show only the problems",
      intro: "Hide healthy checks to see what needs attention.",
      steps: ["Open the level menu in the toolbar.", "Select **WARN** to hide OK checks."],
      demo: { minLevel: LEVELS.WARN } satisfies Partial<DiagnosticSummaryConfig>,
    },
    {
      title: "Find one device's checks",
      intro: "The filter fuzzy-matches hardware ID and check name.",
      steps: ["Type part of the name in **Filter**, e.g. `motor`."],
      demo: { hardwareIdFilter: "motor" } satisfies Partial<DiagnosticSummaryConfig>,
    },
    {
      title: "See when a check went bad",
      intro: "Each check's timeline shows its level over the whole recording.",
      steps: [
        "Check that **Show history** is on in **Settings › General** (it is by default).",
        "Click the timeline where its color changes to seek there.",
      ],
      // The default already; set so Show me works and survives the reader turning it off.
      demo: { showHistory: true } satisfies Partial<DiagnosticSummaryConfig>,
    },
    {
      title: "Keep a check on top",
      intro: "Watch one check while the others change order.",
      steps: ["Click **Pin check** next to the check."],
      demo: {
        pinnedIds: [getDiagnosticId(DEMO_BATTERY.hardwareId, DEMO_BATTERY.name)],
      } satisfies Partial<DiagnosticSummaryConfig>,
    },
  ],
};

export default docs;
