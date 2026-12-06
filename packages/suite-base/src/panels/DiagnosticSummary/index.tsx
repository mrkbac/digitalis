// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import Panel from "@digitalis/suite-base/components/Panel";
import { DEFAULT_CONFIG } from "@digitalis/suite-base/panels/DiagnosticSummary/constants";
import DiagnosticSummary from "@digitalis/suite-base/panels/DiagnosticSummary/DiagnosticSummary";

export default Panel(
  Object.assign(DiagnosticSummary, {
    panelType: "DiagnosticSummary",
    defaultConfig: DEFAULT_CONFIG,
  }),
);
