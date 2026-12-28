// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { BookmarksIcon, RestoreIcon } from "@digitalis/theme/src/icons";

/** Buttons of the shared message editor (Call Service and Publish panels). */
export const MESSAGE_EDITOR_BUTTONS = {
  presets: { id: "messageEditorPresets", icon: BookmarksIcon, placement: "inline" },
  resetToTemplate: {
    id: "messageEditorResetToTemplate",
    icon: RestoreIcon,
    placement: "inline",
  },
} as const satisfies Record<string, PanelButton>;
