// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";

const log = Logger.getLogger(__filename);

const STORAGE_KEY = "digitalis.layouts.sharedFavorites";

/**
 * The account's favorite shared layouts as the server last had them, so the app can start on one
 * without waiting for the server. Undefined if they were never loaded here.
 */
export function readStoredFavorites(workspace: string): ReadonlySet<string> | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
      workspace: string;
      ids: string[];
    } | null;
    return stored?.workspace === workspace ? new Set(stored.ids) : undefined;
  } catch {
    return undefined;
  }
}

export function writeStoredFavorites(workspace: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ workspace, ids: [...ids] }) ?? "");
  } catch (error) {
    log.warn("Could not save the favorite layouts", error);
  }
}
