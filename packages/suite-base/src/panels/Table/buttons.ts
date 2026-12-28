// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExpandMoreIcon,
  JumpToFirstIcon,
  JumpToLastIcon,
} from "@digitalis/theme/src/icons";

export const TABLE_BUTTONS = {
  expandRow: { id: "tableExpandRow", icon: ChevronRightIcon, placement: "inline" },
  collapseCell: { id: "tableCollapseCell", icon: ExpandMoreIcon, placement: "inline" },
  firstPage: { id: "tableFirstPage", icon: JumpToFirstIcon, placement: "inline" },
  previousPage: { id: "tablePreviousPage", icon: ChevronLeftIcon, placement: "inline" },
  nextPage: { id: "tableNextPage", icon: ChevronRightIcon, placement: "inline" },
  lastPage: { id: "tableLastPage", icon: JumpToLastIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
