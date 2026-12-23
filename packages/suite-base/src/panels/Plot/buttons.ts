// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  AddIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  FitViewIcon,
  FocusIcon,
  ImageIcon,
  ListIcon,
  RestoreIcon,
  SettingsIcon,
  SquareIcon,
  ZoomInIcon,
} from "@digitalis/theme/src/icons";

import { PLOT_SHORTCUTS } from "./shortcuts";

export const PLOT_BUTTONS = {
  resetView: {
    id: "plotResetView",
    icon: RestoreIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.resetView"),
  },
  fitToData: {
    id: "plotFitToData",
    icon: FitViewIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.fitToData"),
  },
  legend: { id: "plotLegend", icon: ListIcon, placement: "toolbar" },
  boxZoom: {
    id: "plotBoxZoom",
    icon: ZoomInIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.boxZoom"),
  },
  measure: { id: "plotMeasure", icon: FocusIcon, placement: "toolbar" },
  toggleSeries: { id: "plotToggleSeries", icon: SquareIcon, placement: "inline" },
  addSeries: { id: "plotAddSeries", icon: AddIcon, placement: "inline" },
  seriesSettings: { id: "plotSeriesSettings", icon: SettingsIcon, placement: "inline" },
  deleteSeries: { id: "plotDeleteSeries", icon: CloseIcon, placement: "inline" },
  downloadCsv: { id: "plotDownloadCsv", icon: DownloadIcon, placement: "menu" },
  downloadVisibleCsv: {
    id: "plotDownloadVisibleCsv",
    icon: DownloadIcon,
    placement: "menu",
  },
  copyImage: { id: "plotCopyImage", icon: CopyIcon, placement: "menu" },
  savePng: { id: "plotSavePng", icon: ImageIcon, placement: "menu" },
} as const satisfies Record<string, PanelButton>;
