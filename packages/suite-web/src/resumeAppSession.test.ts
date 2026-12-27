/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

import { SESSION_STORAGE_LAST_FILE_SOURCE } from "@digitalis/suite-base/constants/browserStorageKeys";

const SOURCE = "?ds=foxglove-websocket&ds.url=ws%3A%2F%2Flocalhost%3A8765";
const LAST_FILE = '{"sourceId":"mcap-local-file","title":"example.mcap","recentId":"r1"}';

let installed = true;
let otherWindow = false;
const targets = [window, document].map((target) => ({
  target,
  add: target.addEventListener.bind(target) as typeof window.addEventListener,
}));
const removeListeners: (() => void)[] = [];

function stopApp(): void {
  for (const remove of removeListeners.splice(0)) {
    remove();
  }
}

/** Starts the app as a new page load: fresh module state and listeners. */
async function start(): Promise<void> {
  stopApp();
  for (const { target, add } of targets) {
    vi.spyOn(target, "addEventListener").mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject | null) => {
        add(type, listener!);
        removeListeners.push(() => {
          target.removeEventListener(type, listener!);
        });
      },
    );
  }
  vi.resetModules();
  const { resumeAppSession } = await import("./resumeAppSession");
  await resumeAppSession();
}

async function setVisibility(state: DocumentVisibilityState): Promise<void> {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
  await new Promise((resolve) => setTimeout(resolve, 20));
}

/** The app is closed: a later start has the start URL and empty session storage. */
function closeApp(): void {
  sessionStorage.clear();
  window.history.replaceState(undefined, "", "/");
}

describe("resumeAppSession", () => {
  beforeEach(() => {
    installed = true;
    otherWindow = false;
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.stubGlobal("matchMedia", () => ({ matches: installed }));
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        query: async () => ({ held: otherWindow ? [{ name: "digitalis-app-window" }] : [] }),
        request: async () => {},
      },
    });
    closeApp();
  });

  afterEach(() => {
    stopApp();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "locks");
    closeApp();
  });

  it("brings back the source, time and open file after the app was closed while hidden", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}&time=2026-01-01T00:00:01Z&code=secret`);
    sessionStorage.setItem(SESSION_STORAGE_LAST_FILE_SOURCE, LAST_FILE);
    await setVisibility("hidden");
    closeApp();

    await start();

    const params = new URLSearchParams(window.location.search);
    expect(Object.fromEntries(params)).toEqual({
      ds: "foxglove-websocket",
      "ds.url": "ws://localhost:8765",
      time: "2026-01-01T00:00:01Z",
    });
    expect(sessionStorage.getItem(SESSION_STORAGE_LAST_FILE_SOURCE)).toBe(LAST_FILE);
  });

  it("restores a session only once, so one that crashes the app doesn't come back", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    await setVisibility("hidden");
    closeApp();
    await start();
    expect(window.location.search).not.toBe("");
    closeApp();

    await start();

    expect(window.location.search).toBe("");
  });

  it.each<[string, () => Promise<void> | void]>([
    [
      "the user came back to the app before closing it",
      async () => {
        await setVisibility("visible");
      },
    ],
    ["another window of the app is open", () => void (otherWindow = true)],
    ["it runs in a browser tab", () => void (installed = false)],
    [
      "the session is from yesterday",
      () => void vi.spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 60 * 60 * 1000),
    ],
  ])("starts on the Open screen when %s", async (_name, change) => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    await setVisibility("hidden");
    await change();
    closeApp();

    await start();

    expect(window.location.search).toBe("");
  });

  it("starts on the Open screen after the source was closed", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    await setVisibility("hidden");
    await setVisibility("visible");
    window.history.replaceState(undefined, "", "/");
    await setVisibility("hidden");
    closeApp();

    await start();

    expect(window.location.search).toBe("");
  });

  it("saves nothing when a visible window closes", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    window.dispatchEvent(new Event("pagehide"));
    await setVisibility("hidden");
    closeApp();

    await start();

    expect(window.location.search).toBe("");
  });

  it("lets a link with its own source win", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    await setVisibility("hidden");
    closeApp();
    window.history.replaceState(undefined, "", "/?ds=sample-boreas");

    await start();

    expect(window.location.search).toBe("?ds=sample-boreas");
  });

  it("still starts when the database hangs", async () => {
    vi.stubGlobal("indexedDB", { open: () => new EventTarget() });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await start();

    expect(window.location.search).toBe("");
  });

  it("gives the session to only one of two windows that start together", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    await setVisibility("hidden");
    closeApp();
    vi.resetModules();
    const first = await import("./resumeAppSession");
    vi.resetModules();
    const second = await import("./resumeAppSession");
    const replaceState = vi.spyOn(window.history, "replaceState");
    // Both share this jsdom window: the second one must also look new
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null);

    await Promise.all([first.resumeAppSession(), second.resumeAppSession()]);

    expect(replaceState).toHaveBeenCalledOnce();
  });

  it("keeps the session for the next start when the lookup takes too long", async () => {
    await start();
    window.history.replaceState(undefined, "", `/${SOURCE}`);
    await setVisibility("hidden");
    closeApp();
    let answer = () => {};
    const late = new Promise<void>((resolve) => {
      answer = resolve;
    });
    vi.spyOn(navigator.locks, "query").mockImplementationOnce(async () => {
      await late;
      return { held: [], pending: [] };
    });

    await start();
    expect(window.location.search).toBe("");
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    closeApp();
    await start();

    expect(window.location.search).toContain("ds=foxglove-websocket");
  });
});
