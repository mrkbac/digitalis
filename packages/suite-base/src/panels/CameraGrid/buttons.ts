// SPDX-License-Identifier: MPL-2.0

import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";

export const CAMERA_GRID_BUTTONS = {
  downloadImage: {
    id: "cameraGridDownloadImage",
    icon: FileDownloadOutlinedIcon,
    placement: "menu",
  },
  copyImage: { id: "cameraGridCopyImage", icon: ContentCopyIcon, placement: "menu" },
} as const satisfies Record<string, PanelButton>;
