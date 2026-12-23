// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { CopyIcon, DownloadIcon } from "@digitalis/theme/src/icons";

export const CAMERA_GRID_BUTTONS = {
  downloadImage: {
    id: "cameraGridDownloadImage",
    icon: DownloadIcon,
    placement: "menu",
  },
  copyImage: { id: "cameraGridCopyImage", icon: CopyIcon, placement: "menu" },
} as const satisfies Record<string, PanelButton>;
