// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DeleteIcon,
  DownloadIcon,
  MeasureIcon,
  PinIcon,
  RestoreIcon,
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
  resetView: {
    id: "stateTransitionsResetView",
    icon: RestoreIcon,
    placement: "toolbar",
  },
  measure: { id: "stateTransitionsMeasure", icon: MeasureIcon, placement: "toolbar" },
  playbackBar: { id: "stateTransitionsPlaybackBar", icon: PinIcon, placement: "inline" },
  deleteSeries: { id: "stateTransitionsDeleteSeries", icon: DeleteIcon, placement: "inline" },
  copyImage: { id: "stateTransitionsCopyImage", icon: CopyIcon, placement: "menu" },
  savePng: { id: "stateTransitionsSavePng", icon: DownloadIcon, placement: "menu" },
} as const satisfies Record<string, PanelButton>;
