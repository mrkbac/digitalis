// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { diagnosticsFixture } from "@digitalis/suite-base/panels/DiagnosticSummary/demo";
import { DEMO_BATTERY } from "@digitalis/suite-base/panels/DiagnosticSummary/docs";

import type { DiagnosticStatusConfig } from "./types";

const config: Partial<DiagnosticStatusConfig> = {
  selectedHardwareId: DEMO_BATTERY.hardwareId,
  selectedName: DEMO_BATTERY.name,
};

const demo: PanelDemo = {
  caption: "Sample data: 20 s of a robot's diagnostics, with a few checks going bad.",
  fixture: diagnosticsFixture,
  config,
};
export default demo;
