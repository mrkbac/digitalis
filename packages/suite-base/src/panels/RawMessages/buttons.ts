// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { RAW_MESSAGES_SHORTCUTS } from "@digitalis/suite-base/panels/RawMessages/shortcuts";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  ChartIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CollapseAllIcon,
  CopyIcon,
  DifferenceIcon,
  DragIcon,
  ExpandAllIcon,
  FilterIcon,
  ScatterIcon,
  SearchIcon,
  SkipNextIcon,
  StepLineIcon,
} from "@digitalis/theme/src/icons";

export const RAW_MESSAGES_BUTTONS = {
  expandAll: { id: "rawMessagesExpandAll", icon: ExpandAllIcon, placement: "toolbar" },
  collapseAll: { id: "rawMessagesCollapseAll", icon: CollapseAllIcon, placement: "toolbar" },
  diff: { id: "rawMessagesDiff", icon: DifferenceIcon, placement: "toolbar" },
  search: {
    id: "rawMessagesSearch",
    icon: SearchIcon,
    placement: "toolbar",
    shortcut: shortcutById(RAW_MESSAGES_SHORTCUTS, "rawMessages.search"),
  },
  previousMessage: {
    id: "rawMessagesPreviousMessage",
    icon: ChevronLeftIcon,
    placement: "inline",
  },
  nextMessage: { id: "rawMessagesNextMessage", icon: ChevronRightIcon, placement: "inline" },
  copyMessage: { id: "rawMessagesCopyMessage", icon: CopyIcon, placement: "inline" },
  dragValue: { id: "rawMessagesDragValue", icon: DragIcon, placement: "inline" },
  copyValue: { id: "rawMessagesCopyValue", icon: CopyIcon, placement: "inline" },
  goTo: { id: "rawMessagesGoTo", icon: SkipNextIcon, placement: "inline" },
  filter: { id: "rawMessagesFilter", icon: FilterIcon, placement: "inline" },
  plotLine: { id: "rawMessagesPlotLine", icon: ChartIcon, placement: "inline" },
  plotScatter: { id: "rawMessagesPlotScatter", icon: ScatterIcon, placement: "inline" },
  stateTransitions: {
    id: "rawMessagesStateTransitions",
    icon: StepLineIcon,
    placement: "inline",
  },
} as const satisfies Record<string, PanelButton>;
