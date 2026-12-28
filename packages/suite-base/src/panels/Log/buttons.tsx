// SPDX-License-Identifier: MPL-2.0

import { type PanelButton, RegexLabel } from "@digitalis/suite-base/components/PanelButton";
import { Typography } from "@digitalis/suite-base/ui";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  ExpandLessIcon,
  JumpToEndIcon,
  TextIcon,
} from "@digitalis/theme/src/icons";

/** An example count, as the icon of the button that shows a message's repeats. */
function RepeatCountLabel(): React.JSX.Element {
  return (
    <Typography variant="caption" style={{ fontFamily: "monospace", lineHeight: 1 }}>
      12
    </Typography>
  );
}

export const LOG_BUTTONS = {
  matchCase: { id: "logMatchCase", icon: TextIcon, placement: "inline" },
  regex: { id: "logRegex", icon: RegexLabel, placement: "inline" },
  previousProblem: { id: "logPreviousProblem", icon: ArrowUpIcon, placement: "inline" },
  nextProblem: { id: "logNextProblem", icon: ArrowDownIcon, placement: "inline" },
  copy: { id: "logCopy", icon: CopyIcon, placement: "menu" },
  copyMessage: { id: "logCopyMessage", icon: CopyIcon, placement: "inline" },
  expandRepeats: { id: "logExpandRepeats", icon: RepeatCountLabel, placement: "inline" },
  collapseRepeats: { id: "logCollapseRepeats", icon: ExpandLessIcon, placement: "inline" },
  followPlayhead: { id: "logFollowPlayhead", icon: JumpToEndIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
