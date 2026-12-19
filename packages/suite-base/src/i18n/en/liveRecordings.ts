// SPDX-License-Identifier: MPL-2.0

export const liveRecordings = {
  allowFolder: "Allow access",
  budget: "{{used}} of {{budget}}",
  budgetHint:
    "Space used in browser storage. When it's full, the oldest recordings are deleted. Recordings waiting for a picked folder may use {{factor}} times this space first.",
  chooseFolder: "Save to folder…",
  close: "Close",
  folderName: "Folder: {{name}}",
  delete: "Delete",
  download: "Download",
  folderHint:
    "Finished recordings stay in browser storage, where clearing site data deletes them. Pick a folder to move them there instead.",
  folderInUse: "Finished recordings are moved to the folder {{name}}.",
  folderNeedsAccess:
    "Allow access to the folder {{name}} to move finished recordings there. Until then they wait in browser storage, up to {{factor}} times the disk budget; past that the oldest are deleted.",
  liveSession: "Live session",
  recordingNow: "Recording now: {{machines}}",
  search: "Search recordings: machine, topic:gps, duration>5m…",
  recordingOff: "Recording is off. Turn it on in Settings under Live history.",
  stopUsingFolder: "Stop using folder",
  stopUsingFolderDeletes:
    "{{count}} recording(s) are only in browser storage. Without a folder, the disk budget applies to them again: a live recording, including one running now, deletes the oldest that don't fit. Download them first to keep them.",
  title: "Live recordings",
  unsupported: "This browser can't record to disk.",
};
