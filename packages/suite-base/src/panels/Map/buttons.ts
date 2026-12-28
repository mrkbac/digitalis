// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  AddIcon,
  AddPlaceIcon,
  AltitudeIcon,
  CheckIcon,
  CloseIcon,
  CompassIcon,
  CopyIcon,
  DeleteIcon,
  DeltaIcon,
  DownloadIcon,
  FitViewIcon,
  FolderOpenIcon,
  MeasureIcon,
  MyLocationIcon,
  PlaceIcon,
  RemoveIcon,
  UndoIcon,
} from "@digitalis/theme/src/icons";

import { MAP_SHORTCUTS } from "./shortcuts";

export const MAP_BUTTONS = {
  zoomIn: { id: "mapZoomIn", icon: AddIcon, placement: "overlay" },
  zoomOut: { id: "mapZoomOut", icon: RemoveIcon, placement: "overlay" },
  compass: { id: "mapCompass", icon: CompassIcon, placement: "overlay" },
  recenter: { id: "mapRecenter", icon: MyLocationIcon, placement: "overlay" },
  zoomToData: { id: "mapZoomToData", icon: FitViewIcon, placement: "overlay" },
  measuringTools: {
    id: "mapMeasuringTools",
    icon: MeasureIcon,
    placement: "overlay",
    keywords: ["measure", "distance", "height"],
  },
  // In the menu of the measuring tools
  distance: { id: "mapMeasureDistance", icon: MeasureIcon, placement: "overlay" },
  height: { id: "mapMeasureHeight", icon: AltitudeIcon, placement: "overlay" },
  angle: { id: "mapMeasureAngle", icon: DeltaIcon, placement: "overlay" },
  point: { id: "mapPinPoints", icon: AddPlaceIcon, placement: "overlay" },
  clearAll: { id: "mapClearMeasurements", icon: DeleteIcon, placement: "overlay" },
  goTo: { id: "mapGoTo", icon: PlaceIcon, placement: "menu" },
  openFile: { id: "mapOpenFile", icon: FolderOpenIcon, placement: "menu" },
  copyImage: { id: "mapCopyImage", icon: CopyIcon, placement: "menu" },
  savePng: { id: "mapSavePng", icon: DownloadIcon, placement: "menu" },
  downloadGeoJson: {
    id: "mapDownloadGeoJson",
    icon: DownloadIcon,
    placement: "menu",
  },
  downloadGpx: { id: "mapDownloadGpx", icon: DownloadIcon, placement: "menu" },
  downloadKml: { id: "mapDownloadKml", icon: DownloadIcon, placement: "menu" },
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
    icon: DeleteIcon,
    placement: "inline",
    shortcut: shortcutById(MAP_SHORTCUTS, "map.deleteMeasurement"),
  },
} as const satisfies Record<string, PanelButton>;
