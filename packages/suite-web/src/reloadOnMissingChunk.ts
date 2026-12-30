// SPDX-License-Identifier: MPL-2.0

import { reloadToLatestVersion } from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";

export type LoadChunk = (chunkId: string | number) => Promise<unknown>;

/** From a reload being on its way to the page going away. Longer means that it doesn't come. */
const MAX_RELOAD_WAIT_MS = 10_000;

/**
 * Wraps the bundler's chunk loader. A window on an older build that misses a chunk switches to the
 * latest version. Until it reloads, the import stays pending: a failed one would replace the app
 * with an error, and the workspace couldn't save the session any more. When no reload comes, the
 * import fails as usual.
 */
export function reloadOnMissingChunk(loadChunk: LoadChunk): LoadChunk {
  return async (chunkId) => {
    try {
      return await loadChunk(chunkId);
    } catch (error: unknown) {
      const { request } = error as { request?: string };
      if (await reloadToLatestVersion(request)) {
        await new Promise((resolve) => setTimeout(resolve, MAX_RELOAD_WAIT_MS));
      }
      throw error;
    }
  };
}
