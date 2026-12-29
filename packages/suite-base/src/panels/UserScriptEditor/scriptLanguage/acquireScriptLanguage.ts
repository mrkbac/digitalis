// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import type { ScriptLanguage, ScriptLanguageService } from "./types";

let shared: { language: ScriptLanguage; worker: Worker; users: number } | undefined;

/**
 * The type checker, in a worker that all script editors share: it holds the types of every library.
 * The worker ends when the last editor releases it.
 */
export function acquireScriptLanguage(): { language: ScriptLanguage; release: () => void } {
  if (!shared) {
    const worker = new Worker(new URL("./scriptLanguage.worker", import.meta.url));
    shared = { language: Comlink.wrap<ScriptLanguageService>(worker), worker, users: 0 };
  }
  const acquired = shared;
  acquired.users++;
  return {
    language: acquired.language,
    release: () => {
      acquired.users--;
      if (acquired.users === 0) {
        acquired.worker.terminate();
        shared = undefined;
      }
    },
  };
}
