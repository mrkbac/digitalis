// SPDX-License-Identifier: MPL-2.0

import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import DoubleArrowDownIcon from "@mui/icons-material/KeyboardDoubleArrowDown";
import TitleIcon from "@mui/icons-material/Title";
import { Typography } from "@mui/material";

import { type PanelButton, RegexLabel } from "@digitalis/suite-base/components/PanelButton";

/** An example count, as the icon of the button that shows a message's repeats. */
function RepeatCountLabel(): React.JSX.Element {
  return (
    <Typography variant="caption" style={{ fontFamily: "monospace", lineHeight: 1 }}>
      12
    </Typography>
  );
}

export const LOG_BUTTONS = {
  copy: { id: "logCopy", icon: ContentCopyIcon, placement: "toolbar" },
  matchCase: { id: "logMatchCase", icon: TitleIcon, placement: "inline" },
  regex: { id: "logRegex", icon: RegexLabel, placement: "inline" },
  previousProblem: { id: "logPreviousProblem", icon: ArrowUpwardIcon, placement: "inline" },
  nextProblem: { id: "logNextProblem", icon: ArrowDownwardIcon, placement: "inline" },
  copyMessage: { id: "logCopyMessage", icon: ContentCopyIcon, placement: "inline" },
  expandRepeats: { id: "logExpandRepeats", icon: RepeatCountLabel, placement: "inline" },
  collapseRepeats: { id: "logCollapseRepeats", icon: ExpandLessIcon, placement: "inline" },
  followPlayhead: { id: "logFollowPlayhead", icon: DoubleArrowDownIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
