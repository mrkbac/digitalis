// SPDX-License-Identifier: MPL-2.0

/** Resolves once the browser has nothing urgent to do, after `timeoutMs` at the latest. */
export async function whenIdle(timeoutMs: number): Promise<void> {
  await new Promise<void>((resolve) => {
    // Safari has no requestIdleCallback
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(
        () => {
          resolve();
        },
        { timeout: timeoutMs },
      );
    } else {
      setTimeout(resolve, Math.min(timeoutMs, 1000));
    }
  });
}
