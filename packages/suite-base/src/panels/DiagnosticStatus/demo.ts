// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import { DEMO_BATTERY } from "@digitalis/suite-base/panels/DiagnosticSummary/docs";

import type { DiagnosticStatusConfig } from "./types";

const config: Partial<DiagnosticStatusConfig> = {
  selectedHardwareId: DEMO_BATTERY.hardwareId,
  selectedName: DEMO_BATTERY.name,
};

const demo: PanelDemo = {
  caption:
    "The demo robot's battery check: low charge from 11 s, late in its turn between two rows.",
  data: world(),
  config,
};
export default demo;
