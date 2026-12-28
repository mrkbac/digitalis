// SPDX-License-Identifier: MPL-2.0

import AddIcon from "@mui/icons-material/Add";
import AddLocationAltOutlinedIcon from "@mui/icons-material/AddLocationAltOutlined";
import ChangeHistoryIcon from "@mui/icons-material/ChangeHistory";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteForeverOutlinedIcon from "@mui/icons-material/DeleteForeverOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import ExploreOutlinedIcon from "@mui/icons-material/ExploreOutlined";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FileOpenOutlinedIcon from "@mui/icons-material/FileOpenOutlined";
import FitScreenIcon from "@mui/icons-material/FitScreen";
import HeightIcon from "@mui/icons-material/Height";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import MyLocationIcon from "@mui/icons-material/MyLocation";
import PlaceOutlinedIcon from "@mui/icons-material/PlaceOutlined";
import RemoveIcon from "@mui/icons-material/Remove";
import StraightenIcon from "@mui/icons-material/Straighten";
import UndoIcon from "@mui/icons-material/Undo";

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";

import { MAP_SHORTCUTS } from "./shortcuts";

export const MAP_BUTTONS = {
  zoomIn: { id: "mapZoomIn", icon: AddIcon, placement: "overlay" },
  zoomOut: { id: "mapZoomOut", icon: RemoveIcon, placement: "overlay" },
  compass: { id: "mapCompass", icon: ExploreOutlinedIcon, placement: "overlay" },
  recenter: { id: "mapRecenter", icon: MyLocationIcon, placement: "overlay" },
  zoomToData: { id: "mapZoomToData", icon: FitScreenIcon, placement: "overlay" },
  measuringTools: {
    id: "mapMeasuringTools",
    icon: StraightenIcon,
    placement: "overlay",
    keywords: ["measure", "distance", "height"],
  },
  // In the menu of the measuring tools
  distance: { id: "mapMeasureDistance", icon: StraightenIcon, placement: "overlay" },
  height: { id: "mapMeasureHeight", icon: HeightIcon, placement: "overlay" },
  angle: { id: "mapMeasureAngle", icon: ChangeHistoryIcon, placement: "overlay" },
  point: { id: "mapPinPoints", icon: AddLocationAltOutlinedIcon, placement: "overlay" },
  clearAll: { id: "mapClearMeasurements", icon: DeleteOutlinedIcon, placement: "overlay" },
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
  stopMeasuring: { id: "mapStopMeasuring", icon: CloseIcon, placement: "inline" },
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
