// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { AddIcon, CloseIcon } from "@digitalis/theme/src/icons";

export const TAB_BUTTONS = {
  add: { id: "tabAdd", icon: AddIcon, placement: "toolbar" },
  close: { id: "tabClose", icon: CloseIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
