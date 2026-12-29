// SPDX-License-Identifier: MPL-2.0

// Imported by the generated service worker (rspackConfigs.ts), after the build-files.<hash>.js that
// lists this build's lazy files. An update is applied when all windows are closed, which can be
// while offline: a browser that has a full offline copy (src/offlineCopy.ts) gets the new build's
// lazy files before the update counts as installed. Without that, the new version would start
// offline but could not open a panel or a file. A browser without a full copy gets the new versions
// of the scripts and styles it has used (other files have only a hash for a name).
//
// Also tells open windows how far the update's download is (useServiceWorkerUpdate.ts), including
// the files that workbox precaches.
const FILES_CACHE = "lichtblick-assets"; // RUNTIME_CACHE_NAME in src/assetCache.ts
const OFFLINE_COPY_CACHE = "digitalis-offline-copy"; // same name in src/assetCache.ts
const PARALLEL_DOWNLOADS = 4;
const PROGRESS_CHANNEL = "digitalis-update-progress"; // same name in useServiceWorkerUpdate.ts

const originalFetch = self.fetch;

/** The URL without the content hash, which stays the same from build to build. */
function withoutHash(url) {
  return url.replace(/\.[0-9a-f]{16}(?=\.\w+$)/, "");
}

/**
 * Counts the bytes of the build files this install fetches, and posts the percentage. Returns a
 * function that takes the URLs the install needs; nothing is posted before that. Bytes are counted
 * unpacked: the browser hides the packed size.
 */
function trackProgress() {
  const channel = new BroadcastChannel(PROGRESS_CHANNEL);
  const sizes = new Map(
    Object.entries(self.digitalisFileSizes).map(([file, size]) => [
      new URL(file, self.registration.scope).href,
      size,
    ]),
  );
  const received = new Map();
  let expected = [];
  let total = 0;
  let posted;
  const post = () => {
    const loaded = expected.reduce((sum, url) => sum + (received.get(url) ?? 0), 0);
    const percent = Math.floor((100 * loaded) / total);
    if (total > 0 && percent !== posted) {
      posted = percent;
      channel.postMessage(percent);
    }
  };
  const count = async (url, body) => {
    const reader = body.getReader();
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      bytes += value?.byteLength ?? 0;
      received.set(url, done ? sizes.get(url) : Math.min(bytes, sizes.get(url)));
      post();
      if (done) {
        return;
      }
    }
  };
  // workbox has no hook for its precache downloads, so watch every fetch
  self.fetch = async (...args) => {
    const response = await originalFetch(...args);
    const url = typeof args[0] === "string" ? args[0] : args[0].url;
    const body = sizes.has(url) ? response.clone().body : undefined;
    if (body) {
      // a lost connection is reported to whoever asked for the file
      count(url, body).catch(() => {});
    }
    return response;
  };
  return (urls) => {
    expected = [...new Set(urls)];
    total = expected.reduce((sum, url) => sum + (sizes.get(url) ?? 0), 0);
    post();
  };
}

/** The files workbox precaches that no earlier version has left in its cache. */
async function missingPrecacheFiles() {
  const lazy = new Set(self.digitalisBuildFiles);
  const cached = new Set();
  for (const name of await caches.keys()) {
    if (name.startsWith("workbox-precache")) {
      for (const request of await (await caches.open(name)).keys()) {
        cached.add(request.url);
      }
    }
  }
  return Object.keys(self.digitalisFileSizes)
    .filter((file) => !lazy.has(file))
    .map((file) => new URL(file, self.registration.scope).href)
    .filter((url) => !cached.has(url));
}

async function missingLazyFiles(cache) {
  if (navigator.connection?.saveData === true) {
    return [];
  }
  const cached = new Set((await cache.keys()).map((request) => request.url));
  const files = self.digitalisBuildFiles.map((file) => new URL(file, self.registration.scope).href);
  const missing = files.filter((url) => !cached.has(url));
  // Versions before the mark have full copies without it, and a window may be about to set it.
  // Builds share most files, while a browser that only cached what it used has few of them.
  if (!(await caches.has(OFFLINE_COPY_CACHE)) && missing.length > files.length / 2) {
    const used = new Set([...cached].map(withoutHash));
    return missing.filter((url) => used.has(withoutHash(url)));
  }
  return missing;
}

async function completeOfflineCopy() {
  // no active version: the first install, which must not download the whole app up front
  if (!self.registration.active) {
    return;
  }
  // Before the first await, so that it sees workbox's first download
  const expectFiles = trackProgress();
  const cache = await caches.open(FILES_CACHE);
  const missing = await missingLazyFiles(cache);
  expectFiles([...missing, ...(await missingPrecacheFiles())]);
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

self.addEventListener("activate", () => {
  self.fetch = originalFetch;
});
