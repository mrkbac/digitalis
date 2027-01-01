// SPDX-License-Identifier: MPL-2.0

import type { panelButtons } from "./panelButtons";

/**
 * What every built-in panel button does, for the panel guide. Not part of the i18n resources, so
 * that it loads with the guide instead of on every start. The type keeps a button from shipping
 * undocumented.
 */
export const panelButtonHelp: Record<keyof typeof panelButtons, string> = {
  mapZoomIn: "Moves the map closer.",
  mapZoomOut: "Moves the map further away.",
  mapCompass:
    "Shows how the map is turned. Click for north up without tilt, drag to turn and tilt.",
  mapZoomToData: "Fits the map to all shown topics.",
  mapRecenter:
    "Goes back to the followed topic after you moved the map away, and follows it again.",
  mapMeasuringTools: "Opens the tools below. Shows the active one.",
  mapMeasureDistance:
    "Measures a path; close it on its first point to measure an area. Shows the length over terrain with 3D terrain.",
  mapMeasureHeight:
    "Height, horizontal and slope distance, and grade between two points. Needs 3D terrain.",
  mapMeasureAngle:
    "The angle at the middle of three points, in 3D with terrain, plus the other corners.",
  mapPinPoints: "Labels points with their coordinates, plus elevation and slope with 3D terrain.",
  mapClearMeasurements: "Removes every measurement from the map.",
  mapStopMeasuring: "In the result card: turns the tool off. The measurements stay on the map.",
  mapFinishMeasurement: "In the result card while drawing: ends the measurement at its last point.",
  mapUndoPoint: "In the result card while drawing: removes the point placed last.",
  mapDeleteMeasurement: "In the result card: removes the selected measurement from the map.",
  mapGoTo:
    "Moves the map to pasted coordinates, a full plus code or a map link, and pins the place. Pauses following a topic.",
  mapOpenFile:
    "Shows a file from your device as a map layer. It stays in this browser until you sign out; the layout keeps only its name.",
  mapCopyImage: "Copies the map as shown to the clipboard, with its legends and the map credits.",
  mapSavePng: "Saves the same picture as a PNG file.",
  mapDownloadGeoJson:
    "Saves the shown topics and measurements for QGIS and web maps. Ready once the tracks have loaded.",
  mapDownloadGpx: "The same for GPS apps, with the time of every fix. Areas become outlines.",
  mapDownloadKml:
    "The same for Google Earth, on the ground and in the colors of the map. Only GPX and GeoJSON have the time of every fix.",
  plotResetView: "After zooming or panning: returns to the default view.",
  plotZoomToData:
    "Zooms the time axis to the span of the plotted data, e.g. after subscribing late.",
  plotLegend: "Shows or hides the legend.",
  plotBoxZoom: "Zooms to a box drawn over the plot, on both axes or on one.",
  plotMeasure:
    "Shows statistics of the visible range. Click the plot to place P1/P2 markers for the deltas and statistics between them.",
  plotToggleSeries: "Hides or shows a series.",
  plotAddSeries:
    "Type a field to plot, with suggestions. A message (e.g. a vector) adds one series per numeric field. You can also drop fields or topics onto the plot.",
  plotAdjustSeries:
    "Scales and shifts one line, so small and large values fit in one plot. Its values stay as they are.",
  plotSeriesSettings:
    "Opens the series in the settings sidebar: label, color, line style, timestamp.",
  plotDeleteSeries: "Removes the series from the plot.",
  plotDownloadCsv: "Saves all data of the plotted series as a CSV file.",
  plotDownloadVisibleCsv: "Saves only the values in the current view as a CSV file.",
  plotCopyImage: "Copies the plot with its legend to the clipboard as an image.",
  plotDownloadImage: "Saves the plot with its legend as a PNG file.",
  publishRepeat: "Publishes continuously at the repeat rate until stopped.",
  rawMessagesDiff:
    "Compares against the previous message or another path, with changes highlighted.",
  rawMessagesExpandAll: "Opens every node of the tree.",
  rawMessagesCollapseAll: "Shown while every node is open: closes them all.",
  rawMessagesSearch: "Highlights matching fields and values in the message.",
  rawMessagesPreviousMessage: "Jumps to the previous message on the topic.",
  rawMessagesNextMessage: "Jumps to the next message on the topic.",
  rawMessagesCopyMessage: "Copies the whole message as JSON.",
  rawMessagesDragValue: "Grip shown next to a hovered field: carries its path to another panel.",
  rawMessagesCopyValue: "Copies the value as JSON.",
  rawMessagesGoTo:
    "Opens **Go to** with this field: finds the next or previous message with a value, e.g. `> 80`.",
  rawMessagesFilter: "Rewrites the path to keep only array items with this value.",
  rawMessagesPlotLine: "Adds the value to the Plot panel next to this one.",
  rawMessagesPlotScatter:
    "Adds the value across all array items to the Plot panel next to this one.",
  rawMessagesStateTransitions: "Opens the value in a State Transitions panel next to this one.",
  logCopy: "Copies all messages that pass the filters.",
  logMatchCase: "Makes search terms case-sensitive.",
  logRegex: "Treats search terms as regular expressions.",
  logPreviousProblem: "Scrolls to the previous warning or error.",
  logNextProblem: "Scrolls to the next warning or error.",
  logCopyMessage: "Shown on hover: copies that one message.",
  logExpandRepeats: "Shown on a repeated message, with its count: lists every one with its time.",
  logCollapseRepeats: "Shown on listed repeats: folds them back into one line.",
  logFollowPlayhead: "Shown after you scroll away: keeps the latest message in view again.",
  parametersRegex: "Treats the filter as a regular expression.",
  parametersFlatList: "Lists parameters by full name instead of a namespace tree.",
  parametersGroupByNamespace: "Shows parameters as a tree of namespaces.",
  parametersExpandAll: "Shown while a namespace is closed: opens every namespace in the tree.",
  parametersCollapseAll: "Closes every namespace in the tree.",
  parametersSnapshots:
    "Saves, imports or exports parameters as YAML, and picks a snapshot to compare with.",
  parametersExportSnapshot: "In the snapshots menu: downloads that snapshot as a YAML file.",
  parametersDeleteSnapshot: "In the snapshots menu: removes that snapshot from the layout.",
  parametersStopComparing: "Closes the snapshot comparison.",
  parametersSubmitValue: "Shown while editing a value: sets the parameter to it.",
  parametersResetValue: "Shown while editing a value: discards the edit.",
  parametersRestoreValue:
    "Shown on a changed or removed parameter while comparing: sets it back to the snapshot value.",
  topicHealthDetailedStats:
    "In each row: scans the recording, or subscribes on live sources, for the topic's jitter, max gap, delay and bandwidth. Again hides them.",
  topicHealthOpenInRawMessages:
    "In each row: opens the topic in a Raw Messages panel next to this one.",
  transformTreeMeasureFrom:
    "Shown on hover of a frame: starts a frame-to-frame measurement there, shared with the layout's 3D panels.",
  transformTreeMeasureTo: "Shown on hover of a frame: ends the frame-to-frame measurement there.",
  transformTreeCloseEditor: "Closes the offset editor; the offset stays applied.",
  userScriptsScripts: "Names the open script; click it to open another one.",
  userScriptsRename: "In the menu of the script's name: renames the open script.",
  userScriptsDelete: "In the menu of the script's name: deletes the open script.",
  userScriptsHelperFiles:
    "In the menu of the script's name: read-only modules your scripts can import.",
  userScriptsNewScript: "Creates an empty script, or one from an example.",
  userScriptsGoBack: "Shown after opening a helper file or a definition: returns to your script.",
  watchAdd: "Adds the typed message path as a row.",
  watchCopyValue: "Shown on hover: copies the row's current value.",
  watchEditPath: "Shown on hover: edits the row's message path.",
  watchDuplicate: "Shown on hover: adds a copy of the row below it and edits its path.",
  watchRemove: "Shown on hover: removes the row.",
  watchAddAsRow: "Shown on hover of a field in an expanded row: adds that field as its own row.",
  diagnosticStatusCopyStatus: "In each check's header: copies the whole status message as JSON.",
  diagnosticStatusCopyValue: "Next to each value: copies that one value.",
  diagnosticStatusOpenInPlot:
    "Next to a numeric value: adds it to the Plot panel next to this one, opening one if needed.",
  diagnosticStatusOpenInStateTransitions:
    "Next to a text value or the status message: adds it to the State Transitions panel next to this one, opening one if needed.",
  diagnosticSummaryPin: "Next to each check: keeps it at the top of the list.",
  indicatorMuteAlerts:
    "Shown while a rule has an alert: silences this panel's sounds and notifications until turned off.",
  stateTransitionsPreviousMatch:
    "Shown when a series has a condition: seeks to the previous time it became true.",
  stateTransitionsNextMatch:
    "Shown when a series has a condition: seeks to the next time it became true.",
  stateTransitionsResetView:
    "Returns to the default view after zooming or panning. A double-click does the same.",
  stateTransitionsMeasure:
    "Toggles measure mode, which places P1 and P2 markers and shows the time between them.",
  tableExpandRow: "In rows with nested messages or arrays: opens or closes a sub-table.",
  tableCollapseCell: "Shown on an opened object cell: closes it again.",
  tableFirstPage: "Jumps to the first page.",
  tablePreviousPage: "Shows the previous page.",
  tableNextPage: "Shows the next page.",
  tableLastPage: "Jumps to the last page.",
  teleopStop: "Publishes a zero command and ignores input until every control is released.",
  topicGraphTopics:
    "Opens the topic filter: all, none, published, subscribed or (dis)connected topics. Its tooltip names the current choice.",
  topicGraphZoomFit: "Fits the whole graph into the panel.",
  topicGraphOrientation: "Switches between top-down and left-to-right layout.",
  topicGraphCopyImage: "Copies the whole graph to the clipboard as an image.",
  topicGraphSavePng: "Saves the whole graph as a PNG file.",
  topicGraphServices: "Shows or hides service nodes.",
  stackAdd: "Opens the panel list; the panel you pick is added at the end of the stack.",
  stackLayout:
    "Switches between a vertical list, a horizontal row and a grid. Its icon shows the current arrangement.",
  stackTitleBars:
    "Shows or hides the title bars of the panels in the stack. Hidden ones still show while you point at a panel.",
  tabAdd: "Adds an empty tab and switches to it; pick its panels from the list shown in the tab.",
  tabClose: "Shown on a hovered tab: removes it and its panels.",
  stateTransitionsPlaybackBar:
    "Next to each series in the legend: colors the playback bar by its state, also while this panel is hidden. One series at a time.",
  stateTransitionsDeleteSeries: "Next to each series in the legend: removes it from the panel.",
  stateTransitionsCopyImage: "Copies the chart with its series names to the clipboard as an image.",
  stateTransitionsSavePng: "Saves the chart with its series names as a PNG file.",
  threeDeeInspect:
    "Turns on object inspection: shows the selected object's message and placement, and summarizes objects under the cursor.",
  threeDeePerspective: "Switches between a perspective 3D camera and a top-down 2D camera.",
  threeDeeZoomToData:
    "Fits the camera to the shown topics, ignoring map tiles, grids, and frame axes.",
  threeDeeMeasure:
    "Measures points, distances, polylines, angles, areas, heights, and height profiles in the scene.",
  threeDeeMeasureFrames:
    "Shows the distance and rotation between two frames you pick in the scene.",
  threeDeeAdjustFrames:
    "Moves and rotates a frame you pick in the scene, to correct a transform by eye. The recording stays as it is.",
  threeDeePublish:
    "Publishes a point, pose, or pose estimate where you pick in the scene. Shown for ROS connections that can publish.",
  imageDownload:
    "Saves the current image as a PNG, rotated and flipped like the view, without annotations.",
  imageCopyImage:
    "Copies the current image to the clipboard, rotated and flipped like the view, without annotations.",
  imageResetView: "After zooming or panning: fits the whole image again.",
  cameraGridDownloadImage:
    "Saves a camera as a PNG: the maximized or only camera, else the last one selected.",
  cameraGridCopyImage: "Copies the camera that Download image saves to the clipboard.",
  audioMute: "Mutes or unmutes playback without changing the volume.",
  callServiceRestoreRequest: "Copies the selected call's service and request back into the editor.",
  callServiceRerun: "Calls again with the selected call's request.",
  deltaOverlayRemoveMarkerA: "In the measure overlay: removes the first marker.",
  deltaOverlayRemoveMarkerB: "In the measure overlay: removes the second marker.",
  sourceInfoCopyTopicName: "Next to each topic: copies its name.",
  sourceInfoTopicActions:
    "Next to each topic: opens it in a panel, or copies its name or schema. Same as the topic's context menu.",
  messageEditorPresets:
    "Loads a saved message, saves the current one under a name, or deletes a saved one.",
  messageEditorResetToTemplate:
    "Replaces the message with an empty template built from its definition.",
  sourceInfoSortDirection:
    "Flips the order of the chosen sort column; the arrow shows the current direction.",
};
