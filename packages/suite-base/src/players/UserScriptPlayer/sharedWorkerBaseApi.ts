// SPDX-License-Identifier: MPL-2.0

import { inSharedWorker } from "@digitalis/suite-base/util/workers";

/**
 * What both user script workers offer besides their own calls: errors, queued until the main
 * thread registers its handler with onError(), and closing.
 */
export function sharedWorkerBaseApi(): {
  onError: (handler: (message: string) => void) => void;
  close: () => void;
} {
  const scope = global as unknown as SharedWorkerGlobalScope;
  let unsentErrors: string[] = [];
  let sendError = (message: string) => {
    unsentErrors.push(message);
  };
  scope.onerror = (event: ErrorEvent) => {
    sendError(String(event.error));
  };
  scope.onunhandledrejection = (event: PromiseRejectionEvent) => {
    sendError(String(event.reason instanceof Error ? event.reason.message : event.reason));
  };

  if (!inSharedWorker()) {
    // In Chrome, web workers currently (as of March 2020) inherit their Content Security Policy from
    // their associated page, ignoring any policy in the headers of their source file. SharedWorkers
    // use the headers from their source files, though, and we use a CSP to prohibit user scripts
    // workers from making web requests (using enforceFetchIsBlocked.)
    // https://bugs.chromium.org/p/chromium/issues/detail?id=1012640
    throw new Error("Not in a SharedWorker.");
  }

  return {
    onError(handler) {
      sendError = handler;
      for (const message of unsentErrors) {
        handler(message);
      }
      unsentErrors = [];
    },
    // Shared workers need to be closed "from the inside" -- they have no terminate() method.
    close() {
      global.close();
    },
  };
}
