// SPDX-License-Identifier: MPL-2.0

import { toError } from "@digitalis/suite-base/util/toError";

/** Resolves after `ms`; rejects when `signal` aborts. */
export async function wait(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(toError(signal.reason));
    });
  });
}

/** Resolves once the page is on screen; rejects when `signal` aborts. */
export async function untilVisible(signal: AbortSignal): Promise<void> {
  while (document.hidden) {
    await new Promise<void>((resolve, reject) => {
      document.addEventListener(
        "visibilitychange",
        () => {
          resolve();
        },
        { once: true, signal },
      );
      signal.addEventListener("abort", () => {
        reject(toError(signal.reason));
      });
    });
  }
}
