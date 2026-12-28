// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

export const appSettings = {
  about: "About",
  advanced: "Advanced",
  agent: "Agent",
  colorScheme: "Color scheme",
  compactPanels: "Compact panels",
  compactPanelsDescription:
    "Panel toolbars that only show a title are hidden until you point at the panel, and the others are smaller, so panels get more room.",
  crashReports: "Send crash reports",
  crashReportsDescription:
    "When {{appName}} crashes, tell its developers the type of error, where in the code it happened, the app version, your browser and your system. Reports never hold your data, topic names, file names or addresses.",
  crashReportsExample: "Nothing has crashed in this tab. A report looks like this:",
  crashReportsHide: "Hide report",
  crashReportsIpAddress:
    "As with any request, the server can log your IP address and browser details. {{appName}}'s own server keeps them for up to 7 days.",
  crashReportsNotSent: "The last crash in this tab. It was not sent:",
  crashReportsSent: "The last crash in this tab. {{appName}} tried to send it:",
  crashReportsShow: "Show what is sent",
  dark: "Dark",
  debugModeDescription: "Enable panels and features for debugging {{appName}}",
  displayTimestampsIn: "Display timestamps in",
  extensions: "Extensions",
  extensionSandboxDescription:
    "Keep extensions separate from the app. Turn this off only for an extension that doesn't work otherwise.",
  followSystem: "Follow system",
  general: "General",
  followsAccount:
    "Color scheme, timestamps, step size, scrub preview topic, and the agent's model, instructions and saved questions follow your account. Everything else, including API keys and zero data retention, stays on this device.",
  light: "Light",
  messageRate: "Message rate",
  messageRateDisplay: "Display refresh rate",
  stepSize: "Step size",
  liveHistory: "Live history",
  liveHistoryDescription:
    "Kept in memory while connected to a live source, for instant pause and seek. While live sessions are recorded to disk, you can seek back through the whole recording; older parts are read from disk. The memory limit shortens the history in memory when reached; it also shrinks on its own if the browser runs low on memory.",
  liveHistoryLength: "In memory",
  liveHistoryMemory: "Memory limit",
  liveRecordingDisk: "Record live sessions to disk",
  liveRecordingFolder: "Recording folder",
  liveRecordingFolderDescription:
    "Finished recordings move to this folder, where clearing site data can't delete them. After a browser restart, allow access again: until then they wait in browser storage, up to {{factor}} times the disk budget, and past that the oldest are deleted.",
  liveRecordingOff: "Off",
  liveRecordingDescription:
    "Every live connection is recorded to an MCAP file in browser storage. When this much space is used, the oldest recordings are deleted; recordings waiting for a recording folder may use {{factor}} times this space first. Find them under Live recordings in the app menu.",
  memoryUseIndicatorDescription:
    "Show frame rate, worst frame time and JavaScript heap use in the app bar",
  ros: "ROS",
  localResourceFolders: "Local resource folders",
  localResourceFoldersDescription:
    "Select a folder containing ROS packages or model assets. Packages are discovered from package.xml. Use package:// URLs or the folder URL below. Folders are remembered; reselect a folder to rescan it.",
  localResourceFoldersUnsupported:
    "This browser does not support folder access. Use a browser with the File System Access API to load local resources.",
  localResourceFolderSummary_one: "{{name}} — {{count}} ROS package",
  localResourceFolderSummary_other: "{{name}} — {{count}} ROS packages",
  selectResourceFolder: "Select resource folder",
  scanningResourceFolder: "Scanning folder…",
  removeResourceFolder: "Remove folder",
  reconnectResourceFolder: "Allow access",
  resourceFolderNeedsPermission: "{{name}} — access needed",
  rosPackageNotFound:
    'ROS package "{{pkgName}}" or the requested resource was not found. Select its resource folder in Settings and check the resource path.',
  localResourceInvalidManifest: "Invalid ROS package.xml: {{path}}",
  localResourceInvalidUrl: "Invalid local resource URL",
  localResourcePathOutsideFolder: "Local resource path must stay inside its folder",
  localResourceDuplicatePackage:
    'ROS package "{{name}}" exists in multiple selected locations; remove the duplicate package or selected folder',
  localResourceFolderNeedsPermission:
    "A local resource folder needs access again; click Allow access in Settings",
  localResourceFolderUnavailable:
    "Local resource folder is unavailable; select it again in Settings",
  settings: "Settings",
  tailscaleServer: "Headscale server",
  tailscaleServerDescription:
    "Connect via your own Headscale server instead of Tailscale's. Leave empty to use Tailscale. Each server keeps its own sign-in.",
  tailscaleServerInvalid: "Enter an https:// address without a port or path.",
  timestampFormat: "Timestamp format",
  whatsNew: "What's new",
};
