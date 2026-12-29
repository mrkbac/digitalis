// SPDX-License-Identifier: MPL-2.0

import Logger from "@digitalis/log";
import { APP_VERSION } from "@digitalis/suite-base/constants/version";

import {
  ASSET_LIST_FILE,
  type AssetList,
  OFFLINE_COPY_CACHE_NAME,
  PREFETCH_HEADER,
  RUNTIME_CACHE_NAME,
} from "./assetCache";

const log = Logger.getLogger(__filename);

/** Parallel downloads, few enough that the app's own requests aren't starved */
const PARALLEL_DOWNLOADS = 4;
/** A browser tab waits this long, so a quick look at the app doesn't download all of it */
const TAB_DELAY_MS = 15_000;
/** Every window holds this lock plus its version, see hasWindowOnOtherBuild */
const BUILD_LOCK_PREFIX = "digitalis-build:";
const OWN_BUILD_LOCK = `${BUILD_LOCK_PREFIX}${APP_VERSION}`;

/** Network Information API: Chromium only, and not in TypeScript's DOM types. */
type NetworkInformation = { saveData?: boolean; type?: string; effectiveType?: string };

/** Mobile data, a slow connection or the browser's data saver, as far as the browser tells. */
export function isLimitedConnection(connection: NetworkInformation | undefined): boolean {
  return (
    connection?.saveData === true ||
    connection?.type === "cellular" ||
    ["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "")
  );
}

/** Copies one build file into the cache. Returns false when that failed. */
export async function cacheAsset(cache: Cache, url: string): Promise<boolean> {
  try {
    // file names are content-hashed, so the HTTP cache copy is always valid: no second download
    const response = await fetch(url, {
      cache: "force-cache",
      headers: { [PREFETCH_HEADER]: "1" },
      priority: "low",
    });
    // same rule as the service worker: the host answers unknown paths with index.html
    if (!response.ok || response.headers.get("content-type")?.startsWith("text/html") === true) {
      return false;
    }
    await cache.put(url, response);
    return true;
  } catch (err: unknown) {
    log.warn("Caching a build file failed", url, err);
    return false;
  }
}

/** An older window still needs the files of its build: the host no longer has them. */
async function hasWindowOnOtherBuild(): Promise<boolean> {
  const { held = [] } = await navigator.locks.query();
  return held.some(
    ({ name }) => name?.startsWith(BUILD_LOCK_PREFIX) === true && name !== OWN_BUILD_LOCK,
  );
}

/**
 * Downloads every file of the deployed build that isn't cached yet. That can be a newer build than
 * this window's: it starts next, maybe offline. Files of other builds are dropped once nothing
 * uses them.
 */
export async function downloadOfflineCopy(): Promise<void> {
  try {
    // build files sit next to sw.js; the page itself may be at a deep link
    const registration = await navigator.serviceWorker.ready;
    const { scope } = registration;
    const hasUpdate = () =>
      registration.installing != undefined || registration.waiting != undefined;
    const cache = await caches.open(RUNTIME_CACHE_NAME);
    // Windows of versions before the lock can't be seen. They are most likely open the first time
    // this runs, so that time drops nothing.
    const hadOfflineCopy = await caches.has(OFFLINE_COPY_CACHE_NAME);
    let downloaded: string | undefined;
    for (;;) {
      const response = await fetch(new URL(ASSET_LIST_FILE, scope), { cache: "no-store" });
      const assetList = (await response.json()) as AssetList;
      if (assetList.version === downloaded) {
        return;
      }
      const wanted = new Set(assetList.files.map((file) => new URL(file, scope).href));
      // Listed before looking for an update: one that starts later adds files this doesn't see
      const cachedRequests = await cache.keys();
      const isPrunable =
        hadOfflineCopy &&
        assetList.version === APP_VERSION &&
        !hasUpdate() &&
        !(await hasWindowOnOtherBuild());
      for (const request of cachedRequests) {
        if (!wanted.delete(request.url) && isPrunable) {
          await cache.delete(request);
        }
      }
      log.info(`Caching ${wanted.size} of ${assetList.files.length} build files for offline use`);
      if (!(await cacheAssets(cache, [...wanted]))) {
        return;
      }
      await caches.open(OFFLINE_COPY_CACHE_NAME);
      // An update that came meanwhile may not have seen the mark and skipped its files
      if (!hasUpdate()) {
        return;
      }
      downloaded = assetList.version;
    }
  } catch (err: unknown) {
    // e.g. started offline: the files cached so far still work
    log.warn("Caching all build files failed", err);
  }
}

/** Returns whether every file was cached. */
async function cacheAssets(cache: Cache, urls: string[]): Promise<boolean> {
  let failures = 0;
  await Promise.all(
    Array.from({ length: PARALLEL_DOWNLOADS }, async () => {
      let url: string | undefined;
      while ((url = urls.pop()) != undefined) {
        if (!(await cacheAsset(cache, url))) {
          failures++;
        }
      }
    }),
  );
  return failures === 0;
}

/**
 * Makes the whole app work offline, including what was never opened. The installed app downloads
 * right away; a browser tab a bit later, and not on a limited connection.
 */
export function keepOfflineCopy(): void {
  // Runs before the compatibility check, so it must not throw in an old browser
  if (!("locks" in navigator)) {
    return;
  }
  // held until the window closes
  void navigator.locks.request(OWN_BUILD_LOCK, { mode: "shared" }, async () => {
    await new Promise(() => {});
  });
  if (matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches) {
    void downloadOfflineCopy();
    return;
  }
  // an embedded view on another site is no reason to download the app
  if (window.top !== window) {
    return;
  }
  setTimeout(() => {
    const { connection } = navigator as { connection?: NetworkInformation };
    if (!isLimitedConnection(connection)) {
      void downloadOfflineCopy();
    }
  }, TAB_DELAY_MS);
}
