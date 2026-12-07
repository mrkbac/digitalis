// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import type { DiagnosticSummaryConfig } from "./types";

const config: Partial<DiagnosticSummaryConfig> = {};

const demo: PanelDemo = {
  caption:
    "The demo robot's diagnostics after its turn: a hot motor, a stopped camera and a low battery.",
  data: world(),
  config,
};
export default demo;
