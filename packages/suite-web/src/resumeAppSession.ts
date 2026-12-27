// SPDX-License-Identifier: MPL-2.0

import { promiseTimeout } from "@digitalis/den/async";
import Logger from "@digitalis/log";
import {
  SESSION_STORAGE_LAST_FILE_SOURCE,
  SESSION_STORAGE_NARROW_SIDEBAR,
} from "@digitalis/suite-base/constants/browserStorageKeys";
import { createKeyValueStore } from "@digitalis/suite-base/util/idbKeyValueStore";

const log = Logger.getLogger(__filename);

// Not local storage: Chrome writes that to disk seconds later, so a killed app can lose it
const STORE = createKeyValueStore("digitalis-app-session", "session");
const SESSION_KEY = "last";

/** Held by each window of the installed app while it runs. */
const APP_WINDOW_LOCK = "digitalis-app-window";
/** Per tab: this window already started once, so its URL and session storage are its own. */
const STARTED_KEY = "digitalis.appStarted";
/** Session storage that a reload keeps and a new window loses. */
const TAB_KEYS = [SESSION_STORAGE_LAST_FILE_SOURCE, SESSION_STORAGE_NARROW_SIDEBAR];
/** A later start is a new session; the source is still in the recents. */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

/** The app waits for this before it shows anything, and a stuck database can hang */
const MAX_WAIT_MS = 1000;

type AppSession = { savedAt: number; search: string; tab: Record<string, string> };

/** The part of the URL that reopens the source at its time. */
function sourceSearch(): string {
  const params = [...new URLSearchParams(window.location.search)].filter(
    ([key]) => key === "ds" || key === "time" || key.startsWith("ds."),
  );
  return new URLSearchParams(params).toString();
}

async function saveSession(): Promise<void> {
  const tab: Record<string, string> = {};
  for (const key of TAB_KEYS) {
    const value = sessionStorage.getItem(key);
    if (value != undefined) {
      tab[key] = value;
    }
  }
  const search = sourceSearch();
  // On the Open screen, or after closing the source, there is nothing to return to
  if (new URLSearchParams(search).has("ds") || SESSION_STORAGE_LAST_FILE_SOURCE in tab) {
    const session: AppSession = { savedAt: Date.now(), search, tab };
    await STORE.set(SESSION_KEY, session);
  } else {
    await STORE.delete(SESSION_KEY);
  }
}

/**
 * Reads and removes the saved session: if restoring it crashes the app, the next start is clean.
 * One transaction, so of two windows starting together only one gets it, and a session saved
 * meanwhile is never removed. Leaves it once the start no longer waits for it.
 */
async function takeSession(isWaiting: () => boolean): Promise<AppSession | undefined> {
  const store = await STORE.readwrite();
  const session = (await store.get(SESSION_KEY)) as AppSession | undefined;
  if (!isWaiting()) {
    return undefined;
  }
  await store.delete(SESSION_KEY);
  await store.transaction.done;
  return session && Date.now() - session.savedAt < MAX_AGE_MS ? session : undefined;
}

async function isOtherAppWindowOpen(): Promise<boolean> {
  const { held = [] } = await navigator.locks.query();
  return held.some((lock) => lock.name === APP_WINDOW_LOCK);
}

async function findSession(): Promise<AppSession | undefined> {
  let isWaiting = true;
  const find = async () =>
    (await isOtherAppWindowOpen()) ? undefined : await takeSession(() => isWaiting);
  try {
    return await promiseTimeout(find(), MAX_WAIT_MS);
  } finally {
    isWaiting = false;
  }
}

/**
 * A phone closes the installed app in the background to free memory, and then starts it anew at
 * its start URL: unlike a reload, that loses the URL and the session storage a reload restores
 * from. So the app saves both while it is hidden, and puts them back when it starts as its only
 * window. Closing a visible window saves nothing. A launch with its own URL (a link) wins. Call it before anything reads the URL.
 */
export async function resumeAppSession(): Promise<void> {
  if (
    !matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)").matches ||
    !("locks" in navigator)
  ) {
    return;
  }
  try {
    const isNewWindow = sessionStorage.getItem(STARTED_KEY) == undefined;
    sessionStorage.setItem(STARTED_KEY, "1");
    if (isNewWindow) {
      const session = await findSession();
      if (session && window.location.search === "" && window.location.hash === "") {
        for (const [key, value] of Object.entries(session.tab)) {
          sessionStorage.setItem(key, value);
        }
        const url = new URL(window.location.href);
        url.search = session.search;
        window.history.replaceState(window.history.state, "", url.href);
      }
    }
  } catch (error: unknown) {
    log.warn("Unable to resume the app session", error);
  }

  // Never settles: the browser releases it when the window closes
  navigator.locks
    .request(APP_WINDOW_LOCK, { mode: "shared" }, async () => {
      await new Promise<void>(() => {});
    })
    .catch((error: unknown) => {
      log.warn("Unable to hold the app window lock", error);
    });

  // Closing or reloading a visible window hides it too, after `pagehide`
  let isLeaving = false;
  window.addEventListener("pagehide", () => {
    isLeaving = true;
  });
  window.addEventListener("pageshow", () => {
    isLeaving = false;
  });
  let pending = Promise.resolve();
  document.addEventListener("visibilitychange", () => {
    const isHidden = document.visibilityState === "hidden";
    if (isHidden && isLeaving) {
      return;
    }
    pending = pending
      .then(async () => {
        await (isHidden ? saveSession() : STORE.delete(SESSION_KEY));
      })
      .catch((error: unknown) => {
        log.warn("Unable to save the app session", error);
      });
  });
}
