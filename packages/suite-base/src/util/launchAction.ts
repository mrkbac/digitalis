// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

import { writeLastFile } from "./lastFileSource";

/** What a shortcut of the installed app's icon asks for (`shortcuts` in manifest.webmanifest). */
const LAUNCH_ACTIONS = ["connect", "file", "last"] as const;
export type LaunchAction = (typeof LAUNCH_ACTIONS)[number];

/** The launch action that waits for the workspace to run it. */
export const useLaunchAction = create<{ action?: LaunchAction }>(() => ({}));

/** The action in a launch URL's `open` parameter. */
export function launchActionFromUrl(url: URL): LaunchAction | undefined {
  const value = url.searchParams.get("open");
  return LAUNCH_ACTIONS.find((action) => action === value);
}

/**
 * Takes the action off the address the app starts with, so a reload doesn't repeat it. Call it
 * before anything reads the address or restores the last file, which the action replaces.
 */
export function takeStartAction(): void {
  const url = new URL(window.location.href);
  const action = launchActionFromUrl(url);
  if (action != undefined) {
    url.searchParams.delete("open");
    window.history.replaceState(window.history.state, "", url.href);
    writeLastFile(undefined);
    useLaunchAction.setState({ action });
  }
}
