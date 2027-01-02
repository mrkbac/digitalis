// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  AddIcon,
  AltitudeIcon,
  CopyIcon,
  DeleteIcon,
  DownloadIcon,
  FitViewIcon,
  ListIcon,
  MeasureIcon,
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
  zoomToData: {
    id: "plotZoomToData",
    icon: FitViewIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.fitToData"),
  },
  boxZoom: {
    id: "plotBoxZoom",
    icon: ZoomInIcon,
    placement: "toolbar",
    shortcut: shortcutById(PLOT_SHORTCUTS, "plot.boxZoom"),
  },
  measure: { id: "plotMeasure", icon: MeasureIcon, placement: "toolbar" },
  legend: { id: "plotLegend", icon: ListIcon, placement: "toolbar" },
  toggleSeries: { id: "plotToggleSeries", icon: SquareIcon, placement: "inline" },
  addSeries: { id: "plotAddSeries", icon: AddIcon, placement: "inline" },
  adjustSeries: { id: "plotAdjustSeries", icon: AltitudeIcon, placement: "inline" },
  seriesSettings: { id: "plotSeriesSettings", icon: SettingsIcon, placement: "inline" },
  deleteSeries: { id: "plotDeleteSeries", icon: DeleteIcon, placement: "inline" },
  copyImage: { id: "plotCopyImage", icon: CopyIcon, placement: "menu" },
  downloadImage: { id: "plotDownloadImage", icon: DownloadIcon, placement: "menu" },
  downloadCsv: { id: "plotDownloadCsv", icon: DownloadIcon, placement: "menu" },
  downloadVisibleCsv: {
    id: "plotDownloadVisibleCsv",
    icon: DownloadIcon,
    placement: "menu",
  },
} as const satisfies Record<string, PanelButton>;
