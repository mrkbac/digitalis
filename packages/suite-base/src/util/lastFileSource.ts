// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";
import { SESSION_STORAGE_LAST_FILE_SOURCE } from "@digitalis/suite-base/constants/browserStorageKeys";

const log = Logger.getLogger(__filename);

/** The local file a tab had open, so a reload can bring it back. */
export type LastFileSource = {
  sourceId: string;
  title: string;
  /** The recent entry it was opened as; entries stored before it existed match by title */
  recentId?: string;
  /** The browser gave no file handle, so only the user can open the file again */
  needsPick?: boolean;
};

// Reopening on reload is a convenience: blocked storage or a bad value must not break the app
export function readLastFile(): LastFileSource | undefined {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(SESSION_STORAGE_LAST_FILE_SOURCE) ?? "null",
    ) as unknown;
    if (
      typeof value === "object" &&
      value != undefined &&
      "sourceId" in value &&
      typeof value.sourceId === "string"
    ) {
      const { sourceId } = value;
      if ("pickTitle" in value && typeof value.pickTitle === "string") {
        return { sourceId, title: value.pickTitle, needsPick: true };
      }
      if ("title" in value && typeof value.title === "string") {
        const recentId =
          "recentId" in value && typeof value.recentId === "string" ? value.recentId : undefined;
        return { sourceId, title: value.title, recentId };
      }
    }
  } catch (err: unknown) {
    log.warn("Unable to read last file source", err);
  }
  return undefined;
}

export function writeLastFile(lastFile: LastFileSource | undefined): void {
  try {
    if (lastFile) {
      const { needsPick = false, ...stored } = lastFile;
      // Without a `title`, older versions ignore it instead of opening a recent of the same name
      const value = needsPick ? { sourceId: lastFile.sourceId, pickTitle: lastFile.title } : stored;
      sessionStorage.setItem(SESSION_STORAGE_LAST_FILE_SOURCE, JSON.stringify(value) ?? "");
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_LAST_FILE_SOURCE);
    }
  } catch (err: unknown) {
    log.warn("Unable to store last file source", err);
  }
}

/** The last file, unless the URL asks for something else: a link's source or catalog wins. */
export function lastFileToRestore(): LastFileSource | undefined {
  const params = new URL(window.location.href).searchParams;
  return params.has("ds") || params.has("catalog") ? undefined : readLastFile();
}
