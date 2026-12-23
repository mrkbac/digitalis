// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { InsightsIcon, OpenInNewIcon } from "@digitalis/theme/src/icons";

export const TOPIC_HEALTH_BUTTONS = {
  detailedStats: { id: "topicHealthDetailedStats", icon: InsightsIcon, placement: "inline" },
  openInRawMessages: {
    id: "topicHealthOpenInRawMessages",
    icon: OpenInNewIcon,
    placement: "inline",
  },
} as const satisfies Record<string, PanelButton>;
