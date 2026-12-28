/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import type { Mock } from "vitest";

const STORAGE_KEY = "studio.app-configuration.crashReports";

vi.mock("@digitalis/suite-base/constants/config", () => ({
  APP_CONFIG: {
    apiUrl: "https://api.example/",
    version: "1.24.0 (0a1b2c3, built today)",
  },
}));

function crash(column: number) {
  const error = new TypeError("secret is not a function");
  error.stack = `TypeError: ${error.message}\n    at a (${window.location.origin}/main.0123456789abcdef.js:1:${column})`;
  return error;
}

describe("reportCrash", () => {
  let fetchMock: Mock;
  let reporter: typeof import("./crashReporter");

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    // What was sent is remembered per page load
    vi.resetModules();
    reporter = await import("./crashReporter");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([undefined, "false", "null", '"yes"'])(
    "sends nothing when the setting is %s, but keeps the report to show it",
    async (value) => {
      if (value != undefined) {
        localStorage.setItem(STORAGE_KEY, value);
      }

      await reporter.reportCrash("error", crash(1));

      expect(fetchMock).not.toHaveBeenCalled();
      expect(reporter.readLastCrash()).toMatchObject({
        isSendAttempted: false,
        report: { frames: ["main.0123456789abcdef.js:1:1"] },
      });
    },
  );

  it("sends exactly the report it shows, without cookies or the page's address", async () => {
    localStorage.setItem(STORAGE_KEY, "true");

    await reporter.reportCrash("error", crash(1));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example/v1/crash-reports");
    expect(init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    const last = reporter.readLastCrash();
    expect(last?.isSendAttempted).toBe(true);
    expect(JSON.parse(init.body as string)).toEqual(last?.report);
    expect(init.body).not.toContain("secret");
  });

  it("sends a repeated crash once, and a limited number per page load", async () => {
    localStorage.setItem(STORAGE_KEY, "true");

    await reporter.reportCrash("error", crash(1));
    await reporter.reportCrash("error", crash(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    for (let column = 2; column < 30; column++) {
      await reporter.reportCrash("error", crash(column));
    }
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(reporter.readLastCrash()).toMatchObject({ isSendAttempted: false });
  });

  it("sends a crash that happens again after the user turned reports on", async () => {
    await reporter.reportCrash("error", crash(1));
    localStorage.setItem(STORAGE_KEY, "true");
    await reporter.reportCrash("error", crash(1));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the latest crash, also when it is a repeated one", async () => {
    localStorage.setItem(STORAGE_KEY, "true");
    for (const column of [1, 2, 1]) {
      await reporter.reportCrash("error", crash(column));
    }

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(reporter.readLastCrash()).toMatchObject({
      isSendAttempted: true,
      report: { frames: ["main.0123456789abcdef.js:1:1"] },
    });
  });

  it("still says a crash was sent when it repeats after the user turned reports off", async () => {
    localStorage.setItem(STORAGE_KEY, "true");
    await reporter.reportCrash("error", crash(1));
    localStorage.setItem(STORAGE_KEY, "false");
    await reporter.reportCrash("error", crash(1));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reporter.readLastCrash()).toMatchObject({ isSendAttempted: true });
  });

  it("sends the crash and tells listeners when the tab can't store it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(STORAGE_KEY, "true");
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const listener = vi.fn();
    const stop = reporter.listenToLastCrash(listener);

    await reporter.reportCrash("error", crash(1));
    stop();
    await reporter.reportCrash("error", crash(2));

    expect(setItem).toHaveBeenCalledTimes(2);
    setItem.mockRestore();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ isSendAttempted: true }));
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockClear();
  });

  it("doesn't throw when the server can't be reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem(STORAGE_KEY, "true");
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(reporter.reportCrash("error", crash(1))).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockClear();
  });
});
