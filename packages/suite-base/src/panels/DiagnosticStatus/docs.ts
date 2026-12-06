// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { ALLOWED_DATATYPES } from "@digitalis/suite-base/panels/DiagnosticSummary/constants";

import { DIAGNOSTIC_STATUS_BUTTONS } from "./buttons";
import { DEFAULT_CONFIG } from "./constants";
import type { DiagnosticStatusConfig } from "./types";
import { buildStatusPanelSettingsTree } from "./utils/buildStatusPanelSettingsTree";

// A hardware ID in the demo data (DiagnosticSummary/demo.ts).
export const DEMO_HARDWARE_ID = "motor_driver";

const docs: PanelDocs = {
  intro: "Shows the key/value details of one diagnostic check or all checks of one hardware ID.",
  schemas: ALLOWED_DATATYPES,
  buttons: Object.values(DIAGNOSTIC_STATUS_BUTTONS),
  settings: (config) =>
    buildStatusPanelSettingsTree(
      { ...DEFAULT_CONFIG, ...config },
      { available: [], selected: [], subscribed: [] },
      sharedI18nObject.getFixedT(null, "diagnostics"),
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Inspect a device's values",
      intro: "A hardware ID shows all its checks; a check name shows just that one.",
      steps: [
        "Type a hardware ID or check name in the toolbar, e.g. `motor`.",
        "Select it from the list.",
        "Or click a check in **Diagnostics – Summary (ROS)** to open it here.",
      ],
      // Undefined name: all checks of the hardware ID
      demo: {
        selectedHardwareId: DEMO_HARDWARE_ID,
        selectedName: undefined,
      } satisfies Partial<DiagnosticStatusConfig>,
    },
    {
      title: "Plot a value over time",
      intro: "Watch a temperature or voltage change across the recording.",
      steps: ["Click **Open in Plot panel** next to a numeric value."],
    },
    {
      title: "Round long numbers",
      intro: "Some devices report values with many decimals.",
      steps: ["Set **Numeric precision** to `2`."],
      demo: {
        selectedHardwareId: DEMO_HARDWARE_ID,
        selectedName: undefined,
        numericPrecision: 2,
      } satisfies Partial<DiagnosticStatusConfig>,
    },
  ],
  sections: [
    {
      title: "Data",
      items: [["Changed values", "Values flash briefly when they change."]],
    },
  ],
};

export default docs;
