// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import { finishRecording } from "./finishRecording";
import { liveRecordingLockName } from "./liveRecordings";

const api = {
  /** False if the recording is finished already, in use, or can't be finished. */
  finish: async (handle: FileSystemFileHandle): Promise<boolean> =>
    // Shared: keeps the file from being recorded to, moved or deleted, but it isn't "active".
    await navigator.locks.request(
      liveRecordingLockName(handle.name),
      { mode: "shared", ifAvailable: true },
      async (lock) => (lock ? await finishRecording(handle) : false),
    ),
};

export type FinishRecordingWorker = typeof api;

Comlink.expose(api);
