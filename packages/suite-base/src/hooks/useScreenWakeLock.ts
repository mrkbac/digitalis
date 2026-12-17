// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";

/**
 * Keeps the screen on while `active`, like a video player: a robot being watched must not dim
 * mid-run. The browser drops the lock when the page is hidden, so it is asked for again on return.
 */
export function useScreenWakeLock({ active }: { active: boolean }): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) {
      return undefined;
    }
    let lock: WakeLockSentinel | undefined;
    let stopped = false;
    const request = () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      navigator.wakeLock
        .request("screen")
        .then((sentinel) => {
          if (stopped) {
            void sentinel.release();
          } else {
            lock = sentinel;
          }
        })
        // Denied (e.g. battery saver): the screen just dims as usual.
        .catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [active]);
}
