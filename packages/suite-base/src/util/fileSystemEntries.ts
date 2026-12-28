// SPDX-License-Identifier: MPL-2.0

import { pushAll } from "@digitalis/den/collection";

/** The files and folders directly inside a dropped folder. */
export async function readDirectoryEntries(
  directory: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const entries: FileSystemEntry[] = [];
  // readEntries returns at most about 100 entries per call, then an empty batch
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) {
      return entries;
    }
    pushAll(entries, batch);
  }
}

export async function entryToFile(entry: FileSystemFileEntry): Promise<File> {
  return await new Promise<File>((resolve, reject) => {
    entry.file(resolve, reject);
  });
}
