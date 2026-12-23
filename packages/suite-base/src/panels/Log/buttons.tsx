// SPDX-License-Identifier: MPL-2.0

import { type PanelButton, RegexLabel } from "@digitalis/suite-base/components/PanelButton";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  JumpToEndIcon,
  TextIcon,
} from "@digitalis/theme/src/icons";

export const LOG_BUTTONS = {
  copy: { id: "logCopy", icon: CopyIcon, placement: "toolbar" },
  matchCase: { id: "logMatchCase", icon: TextIcon, placement: "inline" },
  regex: { id: "logRegex", icon: RegexLabel, placement: "inline" },
  previousProblem: { id: "logPreviousProblem", icon: ArrowUpIcon, placement: "inline" },
  nextProblem: { id: "logNextProblem", icon: ArrowDownIcon, placement: "inline" },
  copyMessage: { id: "logCopyMessage", icon: CopyIcon, placement: "inline" },
  followPlayhead: { id: "logFollowPlayhead", icon: JumpToEndIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
