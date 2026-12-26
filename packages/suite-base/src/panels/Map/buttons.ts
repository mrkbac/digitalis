// SPDX-License-Identifier: MPL-2.0

import AddLocationAltOutlinedIcon from "@mui/icons-material/AddLocationAltOutlined";
import ChangeHistoryIcon from "@mui/icons-material/ChangeHistory";
import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FileOpenOutlinedIcon from "@mui/icons-material/FileOpenOutlined";
import FitScreenIcon from "@mui/icons-material/FitScreen";
import HeightIcon from "@mui/icons-material/Height";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import MyLocationIcon from "@mui/icons-material/MyLocation";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import StraightenIcon from "@mui/icons-material/Straighten";
import UndoIcon from "@mui/icons-material/Undo";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";

import { MAP_SHORTCUTS } from "./shortcuts";

export const MAP_BUTTONS = {
  zoomToData: { id: "mapZoomToData", icon: FitScreenIcon, placement: "overlay" },
  measuringTools: { id: "mapMeasuringTools", icon: StraightenIcon, placement: "overlay" },
  distance: { id: "mapMeasureDistance", icon: StraightenIcon, placement: "overlay" },
  height: { id: "mapMeasureHeight", icon: HeightIcon, placement: "overlay" },
  angle: { id: "mapMeasureAngle", icon: ChangeHistoryIcon, placement: "overlay" },
  point: { id: "mapPinPoints", icon: AddLocationAltOutlinedIcon, placement: "overlay" },
  clearAll: { id: "mapClearMeasurements", icon: DeleteOutlinedIcon, placement: "overlay" },
  recenter: { id: "mapRecenter", icon: MyLocationIcon, placement: "overlay" },
  goTo: { id: "mapGoTo", icon: PlaceOutlinedIcon, placement: "menu" },
  openFile: { id: "mapOpenFile", icon: FileOpenOutlinedIcon, placement: "menu" },
  copyImage: { id: "mapCopyImage", icon: ContentCopyIcon, placement: "menu" },
  savePng: { id: "mapSavePng", icon: ImageOutlinedIcon, placement: "menu" },
  downloadGeoJson: {
    id: "mapDownloadGeoJson",
    icon: FileDownloadOutlinedIcon,
    placement: "menu",
  },
  downloadGpx: { id: "mapDownloadGpx", icon: FileDownloadOutlinedIcon, placement: "menu" },
  downloadKml: { id: "mapDownloadKml", icon: FileDownloadOutlinedIcon, placement: "menu" },
  // In the measurement's result card
  finishMeasurement: {
    id: "mapFinishMeasurement",
    icon: CheckIcon,
    placement: "inline",
    shortcut: shortcutById(MAP_SHORTCUTS, "map.finish"),
  },
  undoPoint: {
    id: "mapUndoPoint",
    icon: UndoIcon,
    placement: "inline",
    shortcut: shortcutById(MAP_SHORTCUTS, "map.deleteLastPoint"),
  },
  deleteMeasurement: {
    id: "mapDeleteMeasurement",
    icon: DeleteForeverOutlinedIcon,
    placement: "inline",
    shortcut: shortcutById(MAP_SHORTCUTS, "map.deleteMeasurement"),
  },
} as const satisfies Record<string, PanelButton>;
