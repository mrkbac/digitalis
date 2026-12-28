// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import {
  CopyIcon,
  DiamondIcon,
  DownloadIcon,
  FitViewIcon,
  RectangleIcon,
  SwapIcon,
} from "@digitalis/theme/src/icons";

export const TOPIC_GRAPH_BUTTONS = {
  // Its tooltip says which topics are shown; drawn by ExpandingToolbar.
  topics: { id: "topicGraphTopics", icon: DiamondIcon, placement: "overlay" },
  zoomFit: { id: "topicGraphZoomFit", icon: FitViewIcon, placement: "overlay" },
  orientation: {
    id: "topicGraphOrientation",
    icon: SwapIcon,
    placement: "overlay",
  },
  copyImage: { id: "topicGraphCopyImage", icon: CopyIcon, placement: "menu" },
  savePng: { id: "topicGraphSavePng", icon: DownloadIcon, placement: "menu" },
  services: { id: "topicGraphServices", icon: RectangleIcon, placement: "overlay" },
} as const satisfies Record<string, PanelButton>;
