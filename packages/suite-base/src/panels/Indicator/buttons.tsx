// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { VolumeIcon } from "@digitalis/theme/src/icons";

function MuteIcon(): React.JSX.Element {
  return <VolumeIcon fontSize="small" />;
}

export const INDICATOR_BUTTONS = {
  muteAlerts: { id: "indicatorMuteAlerts", icon: MuteIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
