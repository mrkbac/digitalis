// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  FocusIcon,
} from "@digitalis/theme/src/icons";

import { STATE_TRANSITIONS_SHORTCUTS } from "./shortcuts";

export const STATE_TRANSITIONS_BUTTONS = {
  previousMatch: {
    id: "stateTransitionsPreviousMatch",
    icon: ChevronLeftIcon,
    placement: "toolbar",
    shortcut: shortcutById(STATE_TRANSITIONS_SHORTCUTS, "stateTransitions.previous"),
  },
  nextMatch: {
    id: "stateTransitionsNextMatch",
    icon: ChevronRightIcon,
    placement: "toolbar",
    shortcut: shortcutById(STATE_TRANSITIONS_SHORTCUTS, "stateTransitions.next"),
  },
  measure: { id: "stateTransitionsMeasure", icon: FocusIcon, placement: "toolbar" },
  deleteSeries: { id: "stateTransitionsDeleteSeries", icon: CloseIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
