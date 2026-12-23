// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { VolumeIcon } from "@digitalis/theme/src/icons";

export const AUDIO_BUTTONS = {
  mute: { id: "audioMute", icon: VolumeIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
