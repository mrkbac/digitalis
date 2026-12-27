// SPDX-License-Identifier: MPL-2.0

import { createKeyValueStore } from "@digitalis/suite-base/util/idbKeyValueStore";

/**
 * Contents of the files opened in Map panels, by content hash. They stay in this browser: a layout
 * only names them, as it may be synced or shared.
 */
export const openedFiles = createKeyValueStore("lichtblick-map-files", "files");

export async function clearOpenedFiles(): Promise<void> {
  await (await openedFiles.readwrite()).clear();
}
