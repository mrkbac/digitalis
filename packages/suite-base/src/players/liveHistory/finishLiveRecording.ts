// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import Log from "@digitalis/log";

import { endsLikeFinishedMcap } from "./finishRecording";
import type { FinishRecordingWorker } from "./finishRecording.worker";
import type { LiveRecording } from "./liveRecordings";

const log = Log.getLogger(__filename);

/** Attempts of this session, by file name and content: one that failed isn't tried again. */
const attempts = new Map<string, Promise<void>>();

/**
 * The file of a recording that is no longer written. If the app was closed or killed while
 * recording, its missing summary is added first; if that can't be done, the file is as it was.
 */
export async function finishedLiveRecordingFile(recording: LiveRecording): Promise<File> {
  const file = await recording.file();
  if (recording.active || (await endsLikeFinishedMcap(file))) {
    return file;
  }
  const key = `${recording.location}/${file.name}|${file.size}|${file.lastModified}`;
  let attempt = attempts.get(key);
  if (!attempt) {
    attempt = finishInWorker(recording.handle).catch((error: unknown) => {
      log.warn(`Could not add the summary to ${file.name}`, error);
    });
    attempts.set(key, attempt);
  }
  await attempt;
  return await recording.file();
}

/** In a worker, since it reads and decompresses the whole recording. */
async function finishInWorker(handle: FileSystemFileHandle): Promise<void> {
  const worker = new Worker(new URL("./finishRecording.worker", import.meta.url));
  const failed = new Promise<never>((_resolve, reject) => {
    worker.onerror = (event) => {
      reject(new Error(event.message));
    };
  });
  const remote = Comlink.wrap<FinishRecordingWorker>(worker);
  try {
    await Promise.race([remote.finish(handle), failed]);
  } finally {
    remote[Comlink.releaseProxy]();
    worker.terminate();
  }
}
