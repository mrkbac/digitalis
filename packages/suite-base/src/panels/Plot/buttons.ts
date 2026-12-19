// SPDX-License-Identifier: MPL-2.0

import AddIcon from "@mui/icons-material/Add";
import CenterFocusWeakIcon from "@mui/icons-material/CenterFocusWeak";
import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CropSquareIcon from "@mui/icons-material/CropSquare";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FitScreenIcon from "@mui/icons-material/FitScreen";
import FormatListBulletedIcon from "@mui/icons-material/FormatListBulleted";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import SettingsOutlinedIcon from "@mui/icons-material/SettingsOutlined";
import ZoomInIcon from "@mui/icons-material/ZoomIn";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";

import { PLOT_SHORTCUTS } from "./shortcuts";

export const PLOT_BUTTONS = {
  resetView: {
    id: "plotResetView",
    icon: RestartAltIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.resetView"),
  },
  fitToData: {
    id: "plotFitToData",
    icon: FitScreenIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.fitToData"),
  },
  legend: { id: "plotLegend", icon: FormatListBulletedIcon, placement: "toolbar" },
  boxZoom: {
    id: "plotBoxZoom",
    icon: ZoomInIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.boxZoom"),
  },
  measure: { id: "plotMeasure", icon: CenterFocusWeakIcon, placement: "toolbar" },
  toggleSeries: { id: "plotToggleSeries", icon: CropSquareIcon, placement: "inline" },
  addSeries: { id: "plotAddSeries", icon: AddIcon, placement: "inline" },
  seriesSettings: { id: "plotSeriesSettings", icon: SettingsOutlinedIcon, placement: "inline" },
  deleteSeries: { id: "plotDeleteSeries", icon: CloseIcon, placement: "inline" },
  downloadCsv: { id: "plotDownloadCsv", icon: FileDownloadOutlinedIcon, placement: "menu" },
  downloadVisibleCsv: {
    id: "plotDownloadVisibleCsv",
    icon: FileDownloadOutlinedIcon,
    placement: "menu",
  },
  copyImage: { id: "plotCopyImage", icon: ContentCopyIcon, placement: "menu" },
  savePng: { id: "plotSavePng", icon: ImageOutlinedIcon, placement: "menu" },
} as const satisfies Record<string, PanelButton>;
