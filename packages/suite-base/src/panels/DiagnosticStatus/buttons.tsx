// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { ChartIcon, CopyIcon, StepLineIcon } from "@digitalis/theme/src/icons";

function PlotIcon(): React.JSX.Element {
  return <ChartIcon fontSize="inherit" />;
}

function StateTransitionsIcon(): React.JSX.Element {
  return <StepLineIcon fontSize="inherit" />;
}

export const DIAGNOSTIC_STATUS_BUTTONS = {
  copyStatus: { id: "diagnosticStatusCopyStatus", icon: CopyIcon, placement: "inline" },
  copyValue: { id: "diagnosticStatusCopyValue", icon: CopyIcon, placement: "inline" },
  openInPlot: { id: "diagnosticStatusOpenInPlot", icon: PlotIcon, placement: "inline" },
  openInStateTransitions: {
    id: "diagnosticStatusOpenInStateTransitions",
    icon: StateTransitionsIcon,
    placement: "inline",
  },
} as const satisfies Record<string, PanelButton>;
