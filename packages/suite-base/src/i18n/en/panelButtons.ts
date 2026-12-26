// SPDX-License-Identifier: MPL-2.0

/**
 * Title (tooltip) and help (panel guide) of every built-in panel button, keyed by
 * `PanelButton.id`. Both are required, so a button can't ship undocumented.
 */
export const panelButtons = {
  mapZoomIn: { title: "Zoom in", help: "Moves the map closer." },
  mapZoomOut: { title: "Zoom out", help: "Moves the map further away." },
  mapCompass: {
    title: "Reset north",
    help: "Shows how the map is turned. Click for north up without tilt, drag to turn and tilt.",
  },
  mapZoomToData: { title: "Zoom to data", help: "Fits the map to all shown topics." },
  mapRecenter: {
    title: "Re-center",
    help: "Shown after you moved the map away from the followed topic: goes back and follows it again.",
  },
  mapMeasuringTools: {
    title: "Measuring tools",
    help: "Opens the tools below. Shows the active one.",
  },
  mapMeasureDistance: {
    title: "Measure distance and area",
    help: "Measures a path; close it on its first point to measure an area. Shows the length over terrain with 3D terrain.",
  },
  mapMeasureHeight: {
    title: "Measure height difference",
    help: "Height, horizontal and slope distance, and grade between two points. Needs 3D terrain.",
  },
  mapMeasureAngle: {
    title: "Measure angle",
    help: "The angle at the middle of three points, in 3D with terrain, plus the other corners.",
  },
  mapPinPoints: {
    title: "Pin points",
    help: "Labels points with their coordinates, plus elevation and slope with 3D terrain.",
  },
  mapClearMeasurements: {
    title: "Clear all measurements",
    help: "Removes every measurement from the map.",
  },
  mapStopMeasuring: {
    title: "Stop measuring",
    help: "In the result card: turns the tool off. The measurements stay on the map.",
  },
  mapFinishMeasurement: {
    title: "Finish",
    help: "In the result card while drawing: ends the measurement at its last point.",
  },
  mapUndoPoint: {
    title: "Undo last point",
    help: "In the result card while drawing: removes the point placed last.",
  },
  mapDeleteMeasurement: {
    title: "Delete measurement",
    help: "In the result card: removes the selected measurement from the map.",
  },
  mapGoTo: {
    title: "Go to coordinates…",
    help: "Moves the map to pasted coordinates, a full plus code or a map link, and pins the place. Pauses following a topic.",
  },
  mapOpenFile: {
    title: "Open GeoJSON, GPX or KML…",
    help: "Shows a file from your device as a map layer. The layout remembers it in this browser only.",
  },
  mapCopyImage: {
    title: "Copy image",
    help: "Copies the map as shown to the clipboard, with its legends and the map credits.",
  },
  mapSavePng: { title: "Save as PNG", help: "Saves the same picture as a PNG file." },
  mapDownloadGeoJson: {
    title: "Download as GeoJSON",
    help: "Saves the shown topics and measurements for QGIS and web maps. Ready once the tracks have loaded.",
  },
  mapDownloadGpx: {
    title: "Download as GPX",
    help: "The same for GPS apps, with the time of every fix. Areas become outlines.",
  },
  mapDownloadKml: {
    title: "Download as KML",
    help: "The same for Google Earth, on the ground and in the colors of the map. Only GPX and GeoJSON have the time of every fix.",
  },
  plotResetView: {
    title: "Reset view",
    help: "Shown after zooming or panning: returns to the default view.",
  },
  plotFitToData: {
    title: "Fit to data",
    help: "Zooms the time axis to the span of the plotted data, e.g. after subscribing late.",
  },
  plotLegend: { title: "Legend", help: "Shows or hides the legend." },
  plotBoxZoom: {
    title: "Zoom tool",
    help: "Zooms to a box drawn over the plot, on both axes or on one.",
  },
  plotMeasure: {
    title: "Measure delta",
    help: "Shows statistics of the visible range. Click the plot to place P1/P2 markers for the deltas and statistics between them.",
  },
  plotToggleSeries: { title: "Toggle visibility", help: "Hides or shows a series." },
  plotAddSeries: {
    title: "Add series",
    help: "Type a field to plot, with suggestions. A message (e.g. a vector) adds one series per numeric field. You can also drop fields or topics onto the plot.",
  },
  plotSeriesSettings: {
    title: "Series settings",
    help: "Opens the series in the settings sidebar: label, color, line style, timestamp.",
  },
  plotDeleteSeries: { title: "Delete series", help: "Removes the series from the plot." },
  plotDownloadCsv: {
    title: "Download plot data as CSV",
    help: "Saves all data of the plotted series as a CSV file.",
  },
  plotDownloadVisibleCsv: {
    title: "Download visible range as CSV",
    help: "Saves only the values in the current view as a CSV file.",
  },
  plotCopyImage: {
    title: "Copy image",
    help: "Copies the plot with its legend to the clipboard as an image.",
  },
  plotSavePng: { title: "Save as PNG", help: "Saves the plot with its legend as a PNG file." },
  publishRepeat: {
    title: "Publish repeatedly",
    help: "Publishes continuously at the repeat rate until stopped.",
  },
  rawMessagesDiff: {
    title: "Toggle diff",
    help: "Compares against the previous message or another path, with changes highlighted.",
  },
  rawMessagesExpandAll: { title: "Expand all", help: "Opens every node of the tree." },
  rawMessagesCollapseAll: {
    title: "Collapse all",
    help: "Shown while every node is open: closes them all.",
  },
  rawMessagesSearch: {
    title: "Search fields and values",
    help: "Highlights matching fields and values in the message.",
  },
  rawMessagesPreviousMessage: {
    title: "Previous message",
    help: "Jumps to the previous message on the topic.",
  },
  rawMessagesNextMessage: {
    title: "Next message",
    help: "Jumps to the next message on the topic.",
  },
  rawMessagesCopyMessage: { title: "Copy message", help: "Copies the whole message as JSON." },
  rawMessagesDragValue: {
    title: "Drag to a panel",
    help: "Grip shown next to a hovered field: carries its path to another panel.",
  },
  rawMessagesCopyValue: { title: "Copy to clipboard", help: "Copies the value as JSON." },
  rawMessagesFilter: {
    title: "Filter on this value",
    help: "Rewrites the path to keep only array items with this value.",
  },
  rawMessagesPlotLine: {
    title: "Plot this value on a line chart",
    help: "Adds the value to the Plot panel next to this one.",
  },
  rawMessagesPlotScatter: {
    title: "Plot this value on a scatter plot",
    help: "Adds the value across all array items to the Plot panel next to this one.",
  },
  rawMessagesStateTransitions: {
    title: "View state transitions for this value",
    help: "Opens the value in a State Transitions panel next to this one.",
  },
  logCopy: { title: "Copy logs", help: "Copies all messages that pass the filters." },
  logMatchCase: { title: "Match case", help: "Makes search terms case-sensitive." },
  logRegex: {
    title: "Use regular expression",
    help: "Treats search terms as regular expressions.",
  },
  logPreviousProblem: {
    title: "Previous warning or error",
    help: "Scrolls to the previous warning or error.",
  },
  logNextProblem: {
    title: "Next warning or error",
    help: "Scrolls to the next warning or error.",
  },
  logCopyMessage: {
    title: "Copy log message",
    help: "Shown on hover: copies that one message.",
  },
  logExpandRepeats: {
    title: "Show each repeat",
    help: "Shown on a repeated message, with its count: lists every one with its time.",
  },
  logCollapseRepeats: {
    title: "Group repeats again",
    help: "Shown on listed repeats: folds them back into one line.",
  },
  logFollowPlayhead: {
    title: "Follow playhead",
    help: "Shown after you scroll away: keeps the latest message in view again.",
  },
  parametersRegex: {
    title: "Use regular expression",
    help: "Treats the filter as a regular expression.",
  },
  parametersFlatList: {
    title: "Show flat list",
    help: "Lists parameters by full name instead of a namespace tree.",
  },
  parametersGroupByNamespace: {
    title: "Group by namespace",
    help: "Shows parameters as a tree of namespaces.",
  },
  parametersExpandAll: { title: "Expand all", help: "Opens every namespace in the tree." },
  parametersCollapseAll: { title: "Collapse all", help: "Closes every namespace in the tree." },
  parametersSnapshots: {
    title: "Snapshots",
    help: "Saves, imports or exports parameters as YAML, and picks a snapshot to compare with.",
  },
  parametersExportSnapshot: {
    title: "Export as YAML",
    help: "In the snapshots menu: downloads that snapshot as a YAML file.",
  },
  parametersDeleteSnapshot: {
    title: "Delete snapshot",
    help: "In the snapshots menu: removes that snapshot from the layout.",
  },
  parametersStopComparing: { title: "Stop comparing", help: "Closes the snapshot comparison." },
  parametersSubmitValue: {
    title: "Submit",
    help: "Shown while editing a value: sets the parameter to it.",
  },
  parametersResetValue: {
    title: "Reset",
    help: "Shown while editing a value: discards the edit.",
  },
  parametersRestoreValue: {
    title: "Restore snapshot value",
    help: "Shown on a changed or removed parameter while comparing: sets it back to the snapshot value.",
  },
  topicHealthDetailedStats: {
    title: "Detailed statistics",
    help: "In each row: scans the recording, or subscribes on live sources, for the topic's jitter, max gap, delay and bandwidth. Again hides them.",
  },
  topicHealthOpenInRawMessages: {
    title: "Open in Raw Messages",
    help: "In each row: opens the topic in a Raw Messages panel next to this one.",
  },
  transformTreeMeasureFrom: {
    title: "Measure from here",
    help: "Shown on hover of a frame: starts a frame-to-frame measurement there, shared with the layout's 3D panels.",
  },
  transformTreeMeasureTo: {
    title: "Measure to here",
    help: "Shown on hover of a frame: ends the frame-to-frame measurement there.",
  },
  transformTreeCloseEditor: {
    title: "Close",
    help: "Closes the offset editor; the offset stays applied.",
  },
  userScriptsScripts: { title: "Scripts", help: "Lists your scripts; select one to edit it." },
  userScriptsUtilities: {
    title: "Utilities",
    help: "Read-only helper modules your scripts can import.",
  },
  userScriptsTemplates: {
    title: "Templates",
    help: "Example scripts; selecting one creates a new script from it.",
  },
  userScriptsCollapseSidebar: { title: "Collapse", help: "Hides the sidebar's list." },
  userScriptsRename: { title: "Rename", help: "Next to each script: renames it." },
  userScriptsDelete: { title: "Delete", help: "Next to each script: deletes it." },
  userScriptsGoBack: {
    title: "Go back",
    help: "Shown after opening a utility or a definition: returns to the previous file.",
  },
  watchAdd: { title: "Add", help: "Adds the typed message path as a row." },
  watchCopyValue: { title: "Copy value", help: "Shown on hover: copies the row's current value." },
  watchEditPath: { title: "Edit path", help: "Shown on hover: edits the row's message path." },
  watchDuplicate: {
    title: "Duplicate",
    help: "Shown on hover: adds a copy of the row below it and edits its path.",
  },
  watchRemove: { title: "Remove", help: "Shown on hover: removes the row." },
  watchAddAsRow: {
    title: "Add as row",
    help: "Shown on hover of a field in an expanded row: adds that field as its own row.",
  },
  diagnosticStatusCopyStatus: {
    title: "Copy status as JSON",
    help: "In each check's header: copies the whole status message as JSON.",
  },
  diagnosticStatusCopyValue: {
    title: "Copy value",
    help: "Next to each value: copies that one value.",
  },
  diagnosticStatusOpenInPlot: {
    title: "Open in Plot panel",
    help: "Next to a numeric value: adds it to the Plot panel next to this one, opening one if needed.",
  },
  diagnosticStatusOpenInStateTransitions: {
    title: "Open in State Transitions panel",
    help: "Next to a text value or the status message: adds it to the State Transitions panel next to this one, opening one if needed.",
  },
  diagnosticSummaryPin: {
    title: "Pin check",
    help: "Next to each check: keeps it at the top of the list.",
  },
  indicatorMuteAlerts: {
    title: "Mute alerts",
    help: "Shown while a rule has an alert: silences this panel's sounds and notifications until turned off.",
  },
  stateTransitionsPreviousMatch: {
    title: "Previous match",
    help: "Shown when a series has a condition: seeks to the previous time it became true.",
  },
  stateTransitionsNextMatch: {
    title: "Next match",
    help: "Shown when a series has a condition: seeks to the next time it became true.",
  },
  stateTransitionsMeasure: {
    title: "Measure delta",
    help: "Toggles measure mode, which places P1 and P2 markers and shows the time between them.",
  },
  tableExpandRow: {
    title: "Expand row",
    help: "In rows with nested messages or arrays: opens or closes a sub-table.",
  },
  tableCollapseCell: {
    title: "Collapse",
    help: "Shown on an opened object cell: closes it again.",
  },
  tableFirstPage: { title: "First page", help: "Jumps to the first page." },
  tablePreviousPage: { title: "Previous page", help: "Shows the previous page." },
  tableNextPage: { title: "Next page", help: "Shows the next page." },
  tableLastPage: { title: "Last page", help: "Jumps to the last page." },
  teleopStop: {
    title: "Stop",
    help: "Publishes a zero command and ignores input until every control is released.",
  },
  topicGraphTopics: {
    title: "Topics",
    help: "Opens the topic filter: all, none, published, subscribed or (dis)connected topics. Its tooltip names the current choice.",
  },
  topicGraphZoomFit: { title: "Zoom fit", help: "Fits the whole graph into the panel." },
  topicGraphOrientation: {
    title: "Orientation",
    help: "Switches between top-down and left-to-right layout.",
  },
  topicGraphCopyImage: {
    title: "Copy image",
    help: "Copies the whole graph to the clipboard as an image.",
  },
  topicGraphSavePng: { title: "Save as PNG", help: "Saves the whole graph as a PNG file." },
  topicGraphServices: { title: "Show services", help: "Shows or hides service nodes." },
  stackAdd: {
    title: "Add panel",
    help: "Opens the panel list; the panel you pick is added at the end of the stack.",
  },
  stackLayout: {
    title: "Change arrangement",
    help: "Switches between a vertical list, a horizontal row and a grid. Its icon shows the current arrangement.",
  },
  stackTitleBars: {
    title: "Show title bars",
    help: "Shows or hides the title bars of the panels in the stack. Hidden ones still show while you point at a panel.",
  },
  tabAdd: {
    title: "New tab",
    help: "Adds an empty tab and switches to it; pick its panels from the list shown in the tab.",
  },
  tabClose: {
    title: "Close tab",
    help: "Shown on a hovered tab: removes it and its panels.",
  },
  stateTransitionsDeleteSeries: {
    title: "Delete series",
    help: "Next to each series in the legend: removes it from the panel.",
  },
  stateTransitionsCopyImage: {
    title: "Copy image",
    help: "Copies the chart with its series names to the clipboard as an image.",
  },
  stateTransitionsSavePng: {
    title: "Save as PNG",
    help: "Saves the chart with its series names as a PNG file.",
  },
  threeDeeInspect: {
    title: "Inspect objects",
    help: "Turns on object inspection: shows the selected object's message and summarizes objects under the cursor.",
  },
  threeDeePerspective: {
    title: "3D camera",
    help: "Switches between a perspective 3D camera and a top-down 2D camera.",
  },
  threeDeeZoomToData: {
    title: "Zoom to data",
    help: "Fits the camera to the shown topics, ignoring map tiles, grids, and frame axes.",
  },
  threeDeeMeasure: {
    title: "Measure",
    help: "Measures points, distances, polylines, angles, areas, heights, and height profiles in the scene.",
  },
  threeDeeMeasureFrames: {
    title: "Measure between frames",
    help: "Shows the distance and rotation between two frames you pick in the scene.",
  },
  threeDeePublish: {
    title: "Publish",
    help: "Publishes a point, pose, or pose estimate where you pick in the scene. Shown for ROS connections that can publish.",
  },
  imageDownload: {
    title: "Download image",
    help: "Saves the current image as a PNG, rotated and flipped like the view, without annotations.",
  },
  imageCopyImage: {
    title: "Copy image",
    help: "Copies the current image to the clipboard, rotated and flipped like the view, without annotations.",
  },
  imageResetView: {
    title: "Reset view",
    help: "Shown after zooming or panning: fits the whole image again.",
  },
  cameraGridDownloadImage: {
    title: "Download image",
    help: "Saves a camera as a PNG: the maximized or only camera, else the last one selected.",
  },
  cameraGridCopyImage: {
    title: "Copy image",
    help: "Copies the camera that Download image saves to the clipboard.",
  },
  audioMute: { title: "Mute", help: "Mutes or unmutes playback without changing the volume." },
  callServiceRestoreRequest: {
    title: "Restore request",
    help: "Copies the selected call's service and request back into the editor.",
  },
  callServiceRerun: { title: "Re-run call", help: "Calls again with the selected call's request." },
  deltaOverlayRemoveMarkerA: {
    title: "Remove marker A",
    help: "In the measure overlay: removes the first marker.",
  },
  deltaOverlayRemoveMarkerB: {
    title: "Remove marker B",
    help: "In the measure overlay: removes the second marker.",
  },
  sourceInfoCopyTopicName: {
    title: "Copy topic name",
    help: "Next to each topic: copies its name.",
  },
  sourceInfoTopicActions: {
    title: "Open in panel",
    help: "Next to each topic: opens it in a panel, or copies its name or schema. Same as the topic's context menu.",
  },
  messageEditorPresets: {
    title: "Presets",
    help: "Loads a saved message, saves the current one under a name, or deletes a saved one.",
  },
  messageEditorResetToTemplate: {
    title: "Reset to an empty template",
    help: "Replaces the message with an empty template built from its definition.",
  },
  sourceInfoSortDirection: {
    title: "Reverse sort direction",
    help: "Flips the order of the chosen sort column; the arrow shows the current direction.",
  },
} satisfies Record<string, { title: string; help: string }>;
