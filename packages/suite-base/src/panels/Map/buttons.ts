// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { shortcutById } from "@digitalis/suite-base/util/keyboardShortcuts";
import {
  AddPlaceIcon,
  AltitudeIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  DeleteIcon,
  DeltaIcon,
  FitViewIcon,
  MeasureIcon,
  MyLocationIcon,
  UndoIcon,
} from "@digitalis/theme/src/icons";

import { MAP_SHORTCUTS } from "./shortcuts";

export const MAP_BUTTONS = {
  zoomToData: { id: "mapZoomToData", icon: FitViewIcon, placement: "overlay" },
  measuringTools: { id: "mapMeasuringTools", icon: MeasureIcon, placement: "overlay" },
  distance: { id: "mapMeasureDistance", icon: MeasureIcon, placement: "overlay" },
  height: { id: "mapMeasureHeight", icon: AltitudeIcon, placement: "overlay" },
  angle: { id: "mapMeasureAngle", icon: DeltaIcon, placement: "overlay" },
  point: { id: "mapPinPoints", icon: AddPlaceIcon, placement: "overlay" },
  clearAll: { id: "mapClearMeasurements", icon: DeleteIcon, placement: "overlay" },
  recenter: { id: "mapRecenter", icon: MyLocationIcon, placement: "overlay" },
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
