// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { DeleteIcon } from "@digitalis/theme/src/icons";

/** Buttons of the shared delta overlay (Plot and State Transitions measure mode). */
export const DELTA_OVERLAY_BUTTONS = {
  removeMarkerA: { id: "deltaOverlayRemoveMarkerA", icon: DeleteIcon, placement: "inline" },
  removeMarkerB: { id: "deltaOverlayRemoveMarkerB", icon: DeleteIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
