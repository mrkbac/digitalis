// SPDX-License-Identifier: MPL-2.0

import { LOCAL_STORAGE_START_PANELS } from "@digitalis/suite-base/constants/browserStorageKeys";

/** The panel types that were shown last; the next start probably shows them again. */
export function readStartPanels(): string[] {
  try {
    return localStorage.getItem(LOCAL_STORAGE_START_PANELS)?.split("\n") ?? [];
  } catch {
    return [];
  }
}

export function writeStartPanels(types: Iterable<string>): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_START_PANELS, [...new Set(types)].join("\n"));
  } catch {
    // Only a start without them, a little slower
  }
}
