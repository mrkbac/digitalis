// SPDX-License-Identifier: MPL-2.0

import { useSyncExternalStore } from "react";

// Windows that need the tiled layout: the workspace keeps it (and their panels) while any is listed.
// "waiting": opened for a panel that hasn't taken it yet (a Change panel replacement, a monitor
// setup window). It turns "hosted" when the panel shows in it, so it never drops out in between.
const panelWindows = new Map<Window, "waiting" | "hosted">();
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
  panelWindows.set(child, "waiting");
  notifyOpenWindows();
  const cancel = () => {
    child.removeEventListener("pagehide", cancel);
    if (panelWindows.get(child) === "waiting") {
      panelWindows.delete(child);
      notifyOpenWindows();
    }
  };
  child.addEventListener("pagehide", cancel);
  return cancel;
}

/** Lists a window a panel shows in, until the returned cleanup runs. */
export function hostPanelWindow(child: Window): () => void {
  panelWindows.set(child, "hosted");
  notifyOpenWindows();
  return () => {
    panelWindows.delete(child);
    notifyOpenWindows();
  };
}
