// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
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
  StepLineIcon,
} from "@digitalis/theme/src/icons";

export const RAW_MESSAGES_BUTTONS = {
  diff: { id: "rawMessagesDiff", icon: DifferenceIcon, placement: "toolbar" },
  expandAll: { id: "rawMessagesExpandAll", icon: ExpandAllIcon, placement: "toolbar" },
  collapseAll: { id: "rawMessagesCollapseAll", icon: CollapseAllIcon, placement: "toolbar" },
  search: { id: "rawMessagesSearch", icon: SearchIcon, placement: "toolbar" },
  previousMessage: {
    id: "rawMessagesPreviousMessage",
    icon: ChevronLeftIcon,
    placement: "inline",
  },
  nextMessage: { id: "rawMessagesNextMessage", icon: ChevronRightIcon, placement: "inline" },
  copyMessage: { id: "rawMessagesCopyMessage", icon: CopyIcon, placement: "inline" },
  dragValue: { id: "rawMessagesDragValue", icon: DragIcon, placement: "inline" },
  copyValue: { id: "rawMessagesCopyValue", icon: CopyIcon, placement: "inline" },
  filter: { id: "rawMessagesFilter", icon: FilterIcon, placement: "inline" },
  plotLine: { id: "rawMessagesPlotLine", icon: ChartIcon, placement: "inline" },
  plotScatter: { id: "rawMessagesPlotScatter", icon: ScatterIcon, placement: "inline" },
  stateTransitions: {
    id: "rawMessagesStateTransitions",
    icon: StepLineIcon,
    placement: "inline",
  },
} as const satisfies Record<string, PanelButton>;
