// SPDX-License-Identifier: MPL-2.0

import { useSyncExternalStore } from "react";

// Windows that need the tiled layout: the workspace keeps it (and their panels) while any is listed.
// "waiting": opened for a panel that hasn't taken it yet (a Change panel replacement, a monitor
// setup window). It turns "hosted" when the panel shows in it, so it never drops out in between.
// Each listing is its own object: a cleanup removes only its own, never a newer one for the same
// window (the panel a window is handed from lets go after the window is listed as waiting).
type Listing = { state: "waiting" | "hosted" };
const panelWindows = new Map<Window, Listing>();
const list = (child: Window, state: Listing["state"]): (() => void) => {
  const listing = { state };
  panelWindows.set(child, listing);
  notifyOpenWindows();
  return () => {
    if (panelWindows.get(child) === listing) {
      panelWindows.delete(child);
      notifyOpenWindows();
    }
  };
};
const openWindowListeners = new Set<() => void>();
const subscribeOpenWindows = (listener: () => void) => {
  openWindowListeners.add(listener);
  return () => openWindowListeners.delete(listener);
};
const notifyOpenWindows = () => {
  openWindowListeners.forEach((listener) => {
    listener();
  });
};
/** Whether any panel shows in, or is about to take, a window of its own (popout or PiP). */
export function useAnyPanelWindowOpen(): boolean {
  return useSyncExternalStore(subscribeOpenWindows, () => panelWindows.size > 0);
}

/**
 * Lists a window opened ahead of its panel until a panel shows in it or it closes. Returns a cancel
 * for giving the window up before then.
 */
export function waitForPanelWindow(child: Window): () => void {
  const unlist = list(child, "waiting");
  const cancel = () => {
    child.removeEventListener("pagehide", cancel);
    unlist();
  };
  child.addEventListener("pagehide", cancel);
  return cancel;
}

/** Lists a window a panel shows in, until the returned cleanup runs. */
export function hostPanelWindow(child: Window): () => void {
  return list(child, "hosted");
}
