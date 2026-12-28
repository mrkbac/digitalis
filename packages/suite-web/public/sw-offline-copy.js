// SPDX-License-Identifier: MPL-2.0

// Imported by the generated service worker (rspackConfigs.ts), after the build-files.<hash>.js that
// lists this build's lazy files. An update is applied when all windows are closed, which can be
// while offline: a browser that has a full offline copy (src/offlineCopy.ts) gets the new build's
// lazy files before the update counts as installed. Without that, the new version would start
// offline but could not open a panel or a file. A browser without a full copy gets the new versions
// of the scripts and styles it has used (other files have only a hash for a name).
const FILES_CACHE = "lichtblick-assets"; // RUNTIME_CACHE_NAME in src/assetCache.ts
const OFFLINE_COPY_CACHE = "digitalis-offline-copy"; // same name in src/assetCache.ts
const PARALLEL_DOWNLOADS = 4;

/** The URL without the content hash, which stays the same from build to build. */
function withoutHash(url) {
  return url.replace(/\.[0-9a-f]{16}(?=\.\w+$)/, "");
}

async function completeOfflineCopy() {
  // no active version: the first install, which must not download the whole app up front
  if (!self.registration.active) {
    return;
  }
  if (navigator.connection?.saveData === true) {
    return;
  }
  const cache = await caches.open(FILES_CACHE);
  const cached = new Set((await cache.keys()).map((request) => request.url));
  const files = self.digitalisBuildFiles.map((file) => new URL(file, self.registration.scope).href);
  let missing = files.filter((url) => !cached.has(url));
  // Versions before the mark have full copies without it, and a window may be about to set it.
  // Builds share most files, while a browser that only cached what it used has few of them.
  if (!(await caches.has(OFFLINE_COPY_CACHE)) && missing.length > files.length / 2) {
    const used = new Set([...cached].map(withoutHash));
    missing = missing.filter((url) => used.has(withoutHash(url)));
  }
  const download = async () => {
    let url;
    while ((url = missing.pop()) != undefined) {
      // A lost connection rejects, which fails the install: the complete old version stays, and
      // the browser tries again at its next update check with the files stored so far.
      const response = await fetch(url);
      // Anything else must never block updates: a file missing on the host (it answers with
      // index.html) or a full disk only costs the offline copy.
      if (response.ok && response.headers.get("content-type")?.startsWith("text/html") !== true) {
        // Read the body on its own: a connection lost halfway must reject too, a failed write not
        await response.clone().arrayBuffer();
        await cache.put(url, response).catch(() => {});
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, download));
}

self.addEventListener("install", (event) => {
  event.waitUntil(completeOfflineCopy());
});
