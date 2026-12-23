// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { ArrowUpIcon, CopyIcon, OpenInNewIcon } from "@digitalis/theme/src/icons";

export const SOURCE_INFO_BUTTONS = {
  sortDirection: { id: "sourceInfoSortDirection", icon: ArrowUpIcon, placement: "inline" },
  // Drawn by the shared CopyButton, which swaps in a check mark once copied.
  copyTopicName: { id: "sourceInfoCopyTopicName", icon: CopyIcon, placement: "inline" },
  topicActions: { id: "sourceInfoTopicActions", icon: OpenInNewIcon, placement: "inline" },
} as const satisfies Record<string, PanelButton>;
