// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useEffect } from "react";
import { createRoot } from "react-dom/client";

import Logger from "@digitalis/log";
import CssBaseline from "@digitalis/suite-base/components/CssBaseline";
import { loadPanelArea } from "@digitalis/suite-base/components/LazyPanelArea";
import {
  recoverFromMissingAssets,
  reloadToLatestVersion,
} from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";
import { lastFileToRestore } from "@digitalis/suite-base/util/lastFileSource";
import { takeStartAction } from "@digitalis/suite-base/util/launchAction";
import { removeStartScreen } from "@digitalis/suite-base/util/startScreen";
import waitForFonts from "@digitalis/suite-base/util/waitForFonts";
import { whenIdle } from "@digitalis/suite-base/util/whenIdle";

import { CompatibilityBanner } from "./CompatibilityBanner";
import { HASHED_FILE, RUNTIME_CACHE_NAME } from "./assetCache";
import { canRenderApp } from "./canRenderApp";
import { cacheAsset, keepOfflineCopy } from "./offlineCopy";
import { ownFileUrl, watchPageStyleSheets } from "./pageStyleSheets";
import { type LoadChunk, reloadOnMissingChunk } from "./reloadOnMissingChunk";
import { resumeAppSession } from "./resumeAppSession";
import "./startScreen.css";

const log = Logger.getLogger(__filename);

/** The bundler's runtime; `e` loads a chunk for `import()` */
// oxlint-disable-next-line no-underscore-dangle
declare const __webpack_require__: { e: LoadChunk };

function LogAfterRender(props: React.PropsWithChildren): React.JSX.Element {
  useEffect(() => {
    // Integration tests look for this console log to indicate the app has rendered once
    // We use console.debug to bypass our logging library which hides some log levels in prod builds
    console.debug("App rendered");
  }, []);
  return <>{props.children}</>;
}

/**
 * An uncontrolled page (first visit, force refresh) loads its chunks past the service worker.
 * Copy them, and every chunk loaded later in this session, into the service worker's runtime
 * cache so the next start works offline. Observes from the start, so no entry is missed while the
 * service worker installs; the copies wait for it.
 */
function cacheLoadedAssets(): void {
  const cachePromise = navigator.serviceWorker.ready.then(
    async () => await caches.open(RUNTIME_CACHE_NAME),
  );
  // cacheAsset's own fetches show up as resource entries too; never cache a URL twice
  const seen = new Set<string>();
  new PerformanceObserver((list) => {
    const urls = list
      .getEntries()
      .map((entry) => entry.name)
      .filter((url) => {
        const { origin, pathname } = new URL(url);
        // same rule as the service worker's runtime cache route
        const cacheable = origin === location.origin && HASHED_FILE.test(pathname);
        if (!cacheable || seen.has(url)) {
          return false;
        }
        seen.add(url);
        return true;
      });
    for (const url of urls) {
      // each file on its own, so one failure doesn't drop the others. A failed file stays in
      // `seen` (its own fetch shows up as a new entry); the next uncontrolled load retries it.
      void cachePromise.then(
        async (cache) => await cacheAsset(cache, url),
        (err: unknown) => {
          log.warn("Caching loaded assets failed", err);
        },
      );
    }
  }).observe({ type: "resource", buffered: true });
}

/** With all files in the cache, the app would start before the browser gets to draw its first frame. */
async function startScreenPainted(): Promise<void> {
  if (document.visibilityState !== "visible") {
    return;
  }
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      // Runs after the frame, and not later than needed as timers can be
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        resolve();
      };
      port2.postMessage(undefined);
    });
    // No frame comes if the page is covered or gets hidden
    setTimeout(resolve, 100);
  });
}

/** Whether the app goes straight to a source, so its panels come first and not the start page. */
function startsWithSource(): boolean {
  return new URLSearchParams(window.location.search).has("ds") || lastFileToRestore() != undefined;
}

export async function main(): Promise<void> {
  log.debug("initializing");

  window.onerror = (...args) => {
    console.error(...args);
  };

  // A tab opened before a deploy still runs the old build; its lazy chunks are gone from the host
  // (which answers with index.html, blocked by nosniff). Every chunk import fails the same way, so
  // catch it here, once, instead of in each caller. Resource errors don't bubble: listen in capture.
  window.addEventListener(
    "error",
    (event) => {
      const url = ownFileUrl(event.target);
      if (url != undefined) {
        log.warn("File failed to load, switching to the latest version", url);
        void reloadToLatestVersion(url);
      }
    },
    true,
  );
  __webpack_require__.e = reloadOnMissingChunk(__webpack_require__.e);
  // A style sheet of the page itself can fail before this runs
  watchPageStyleSheets((url) => {
    void reloadToLatestVersion(url);
  });

  if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
    // Offline support for the installed PWA; sw.js is generated by workbox in rspackConfigs.ts
    navigator.serviceWorker.register("sw.js").catch((err: unknown) => {
      log.error("Service worker registration failed", err);
    });
    // a window left on an older build switches when a file it needs is gone from the host
    recoverFromMissingAssets();
    if (!navigator.serviceWorker.controller) {
      cacheLoadedAssets();
    }
    keepOfflineCopy();
    // Keep the offline cache from being evicted under storage pressure
    void navigator.storage.persist();
  }

  const rootEl = document.getElementById("root");
  if (!rootEl) {
    throw new Error("missing #root element");
  }

  const canRender = canRenderApp();
  const banner = <CompatibilityBanner isDismissable={canRender} />;

  if (!canRender) {
    removeStartScreen();
    const root = createRoot(rootEl);
    root.render(
      <LogAfterRender>
        <CssBaseline>{banner}</CssBaseline>
      </LogAfterRender>,
    );
    return;
  }

  await startScreenPainted();

  // Async imports delay loading the majority of suite-base code until the CompatibilityBanner can be
  // displayed. Start both at once instead of one after another.
  // Chunk names: the startup budget in rspackConfigs.ts measures these.
  const webRootPromise = import(/* webpackChunkName: "startup-webroot" */ "./WebRoot");
  const earlyPanelAreaPromise = startsWithSource() ? loadPanelArea() : undefined;
  // CssBaseline (imported above) declared the font faces; download them while the JS loads
  const fontsPromise = waitForFonts();
  const { installDevtoolsFormatters, overwriteFetch, initI18n, StudioApp, completeLoginRedirect } =
    await import(/* webpackChunkName: "startup-app" */ "@digitalis/suite-base");
  installDevtoolsFormatters();
  overwriteFetch();
  // Before anything reads the URL: a login redirect carries a code and restores the original URL.
  await completeLoginRedirect().catch((error: unknown) => {
    log.error("Login failed", error);
  });
  await resumeAppSession();
  takeStartAction();
  // consider moving waitForFonts into App to display an app loading screen
  await Promise.all([
    fontsPromise,
    initI18n(),
    earlyPanelAreaPromise,
    // Again: a resumed session brings its source only now
    startsWithSource() ? loadPanelArea() : undefined,
  ]);

  const { WebRoot } = await webRootPromise;

  const root = createRoot(rootEl);
  root.render(
    <LogAfterRender>
      {banner}
      <WebRoot>
        <StudioApp />
      </WebRoot>
    </LogAfterRender>,
  );

  // From the start page, a source is a click away
  await whenIdle(2000);
  await loadPanelArea().catch((error: unknown) => {
    // Loaded again when the panels show
    log.warn("Loading the panel area early failed", error);
  });
}
