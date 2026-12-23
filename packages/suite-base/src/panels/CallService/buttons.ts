// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { RestoreIcon, UndoIcon } from "@digitalis/theme/src/icons";

export const CALL_SERVICE_BUTTONS = {
  restoreRequest: { id: "callServiceRestoreRequest", icon: UndoIcon, placement: "inline" },
  rerun: { id: "callServiceRerun", icon: RestoreIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
