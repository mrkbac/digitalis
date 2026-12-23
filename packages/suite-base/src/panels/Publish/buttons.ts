// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { RepeatIcon } from "@digitalis/theme/src/icons";

export const PUBLISH_BUTTONS = {
  repeat: { id: "publishRepeat", icon: RepeatIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
