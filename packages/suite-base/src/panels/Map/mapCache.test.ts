/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { IDBFactory } from "fake-indexeddb";
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Schemas } from "@digitalis/suite-base/api/organization/client";

const PROXIED = "http://tiles.example.com/1/2/3.png";
vi.mock("@digitalis/suite-base/util/httpProxy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/util/httpProxy")>()),
  needsHttpProxy: (url: string) => url.startsWith("http://"),
}));

type MapCache = typeof import("./mapCache");

const TILE = "https://tiles.example.com/1/2/3.pbf";
const MB = 1024 * 1024;
const fetchMock = vi.fn<typeof fetch>();
let cache: MapCache;
let session: typeof import("@digitalis/suite-base/api/organization/sessionCache");

const answer = (body: BodyInit, headers: Record<string, string> = {}, status = 200) =>
  new Response(body, { status, headers });
const offline = () => fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
const load = async (url = TILE, options: { revalidate?: boolean; signal?: AbortSignal } = {}) =>
  new TextDecoder().decode(
    (await cache.loadMapResource(url, { revalidate: false, ...options })).data,
  );
/** Saving happens after the answer is returned */
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 30));
};

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const response = await fetchMock(url, init);
    // Real responses name their URL; those a test makes don't
    if (!Object.hasOwn(response, "url")) {
      Object.defineProperty(response, "url", { value: url });
    }
    return response;
  });
  vi.stubGlobal("navigator", { storage: { estimate: async () => ({ quota: 100 * MB }) } });
  vi.stubGlobal("isSecureContext", true);
  localStorage.clear();
  vi.resetModules();
  cache = await import("./mapCache");
  session = await import("@digitalis/suite-base/api/organization/sessionCache");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cacheKey", () => {
  it("doesn't contain the credential", async () => {
    expect(await cache.cacheKey(`${TILE}?key=secret`)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("isStorable", () => {
  it.each([
    ["https://tiles.openfreemap.org/planet/1/2/3.pbf", true],
    ["http://localhost:8000/1/2/3.png", true],
    [`${location.origin}/1/2/3.png`, false],
    ["https://tile.openstreetmap.org/1/2/3.png", false],
    ["https://server.arcgisonline.com/ArcGIS/rest/services/x/1/2/3", false],
    ["blob:https://a.com/123", false],
    ["pmtiles://https://a.com/a.pmtiles", false],
  ])("%s: %s", (url, expected) => {
    expect(cache.isStorable(url)).toBe(expected);
  });
});

describe("expiryOf", () => {
  it.each([
    [{ "Cache-Control": "public, max-age=60" }, 61_000],
    [{ "Cache-Control": "max-age=60", Age: "20" }, 41_000],
    [{ "Cache-Control": 'max-age="60"' }, 61_000],
    [{ "Cache-Control": "x-max-age=3600, max-age=0" }, 1000],
    [{ "Cache-Control": "max-age=60s" }, 1000],
    [{ "Cache-Control": 'max-age="60"oops' }, 1000],
    [{ "Cache-Control": 'max-age="60' }, 1000],
    [{ "Cache-Control": 'note="no-store, max-age=5", max-age=60' }, 61_000],
    [{ "Cache-Control": "x-no-store, x-no-cache, max-age=60" }, 61_000],
    [{ "Cache-Control": "no-cache" }, 1000],
    [{ "Cache-Control": "no-store" }, undefined],
    [{ Expires: "Thu, 01 Jan 1970 00:01:00 GMT" }, 60_000],
    [{ Expires: "0" }, expect.any(Number)],
    [{}, 1000],
  ])("%j", (headers, expected) => {
    expect(cache.expiryOf(new Headers(headers as Record<string, string>), 1000)).toEqual(expected);
  });
});

describe("loadMapResource", () => {
  it("shows a fresh copy without a request", async () => {
    fetchMock.mockResolvedValue(answer("tile", { "Cache-Control": "max-age=60" }));
    expect(await load(`${TILE}?key=a`)).toBe("tile");
    await settle();
    expect(await load(`${TILE}?key=a`)).toBe("tile");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("doesn't show a tile to another key or no key, online or offline", async () => {
    fetchMock.mockResolvedValueOnce(answer("private", { "Cache-Control": "max-age=60" }));
    await load(`${TILE}?key=a`);
    await settle();
    fetchMock.mockImplementation(async () => answer("", {}, 401));
    await expect(load(`${TILE}?key=b`)).rejects.toMatchObject({ status: 401 });
    await expect(load(TILE)).rejects.toMatchObject({ status: 401 });
    offline();
    await expect(load(`${TILE}?key=b`)).rejects.toThrow("Failed to fetch");
  });

  it("doesn't show a tile to another account that didn't follow a sign-out", async () => {
    const signIn = (id: string) => {
      session.writeCachedSession("https://api.example.com", {
        user: { id },
      } as Schemas["CurrentSession"]);
    };
    signIn("one");
    fetchMock.mockResolvedValueOnce(answer("private", { "Cache-Control": "max-age=60" }));
    await load(`${TILE}?key=a`);
    await settle();
    offline();
    signIn("two");
    await expect(load(`${TILE}?key=a`)).rejects.toThrow("Failed to fetch");
    signIn("one");
    expect(await load(`${TILE}?key=a`)).toBe("private");
  });

  it.each([
    ["same-origin requests, which send cookies", `${location.origin}/1/2/3.png`, undefined],
    ["requests with cookies", TILE, "include" as const],
  ])("doesn't save %s", async (_name, url, credentials) => {
    fetchMock.mockResolvedValueOnce(answer("tile", { "Cache-Control": "max-age=60" }));
    await cache.loadMapResource(url, { revalidate: false, credentials });
    await settle();
    offline();
    await expect(cache.loadMapResource(url, { revalidate: false, credentials })).rejects.toThrow(
      "Failed to fetch",
    );
  });

  it("refreshes an expired copy online and shows it offline", async () => {
    fetchMock.mockResolvedValueOnce(answer("one")).mockResolvedValueOnce(answer("two"));
    expect(await load()).toBe("one");
    await settle();
    expect(await load()).toBe("two");
    await settle();
    offline();
    expect(await load()).toBe("two");
  });

  it("asks for documents again while the copy is fresh", async () => {
    const headers = { "Cache-Control": "max-age=60" };
    fetchMock
      .mockResolvedValueOnce(answer("one", headers))
      .mockResolvedValueOnce(answer("two", headers));
    await load();
    await settle();
    expect(await load(TILE, { revalidate: true })).toBe("two");
  });

  it("shows the saved copy when the server fails, but not when it refuses", async () => {
    fetchMock.mockResolvedValueOnce(answer("tile"));
    await load();
    await settle();
    fetchMock.mockResolvedValueOnce(answer("", {}, 503));
    expect(await load()).toBe("tile");
    fetchMock.mockResolvedValueOnce(answer("", {}, 403));
    await expect(load()).rejects.toMatchObject({ status: 403 });
  });

  it("keeps to the account of this tab when another tab signs out", async () => {
    session.writeCachedSession("https://api.example.com", {
      user: { id: "one" },
    } as Schemas["CurrentSession"]);
    const key = await cache.cacheKey(TILE);
    localStorage.clear();
    expect(await cache.cacheKey(TILE)).toBe(key);
  });

  it.each([401, 403])("forgets a tile when a slow server answers %s", async (status) => {
    fetchMock.mockResolvedValueOnce(answer("old"));
    await load();
    await settle();
    let respond: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = load();
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await slow).toBe("old");
    vi.useRealTimers();
    respond(answer("", {}, status));
    await settle();
    offline();
    await expect(load()).rejects.toThrow("Failed to fetch");
    expect(cache.hasSavedMaps()).toBe(false);
  });

  it.each([
    [
      "a redirect loads from a provider that forbids it",
      "https://tile.openstreetmap.org/1/2/3.png",
    ],
    ["comes from an unknown address", ""],
  ])("doesn't save what %s", async (_name, url) => {
    const response = answer("tile", { "Cache-Control": "max-age=60" });
    Object.defineProperty(response, "url", { value: url });
    fetchMock.mockResolvedValueOnce(response);
    expect(await load()).toBe("tile");
    await settle();
    offline();
    await expect(load()).rejects.toThrow("Failed to fetch");
  });

  it("saves tiles loaded through the proxy extension, which gives no address", async () => {
    const response = answer("tile", { "Cache-Control": "max-age=60" });
    Object.defineProperty(response, "url", { value: "" });
    fetchMock.mockResolvedValueOnce(response);
    expect(await load(PROXIED)).toBe("tile");
    await settle();
    offline();
    expect(await load(PROXIED)).toBe("tile");
  });

  it("doesn't save a proxied tile that a redirect loaded from a provider that forbids it", async () => {
    const response = answer("tile", { "Cache-Control": "max-age=60" });
    Object.defineProperty(response, "url", { value: "https://tile.openstreetmap.org/1/2/3.png" });
    fetchMock.mockResolvedValueOnce(response);
    expect(await load(PROXIED)).toBe("tile");
    await settle();
    offline();
    await expect(load(PROXIED)).rejects.toThrow("Failed to fetch");
  });

  it("forgets a tile the server no longer has", async () => {
    fetchMock.mockResolvedValueOnce(answer("tile"));
    await load();
    await settle();
    fetchMock.mockResolvedValueOnce(answer("", {}, 404));
    await expect(load()).rejects.toMatchObject({ status: 404 });
    await settle();
    offline();
    await expect(load()).rejects.toThrow("Failed to fetch");
  });

  it.each([
    ["error answers", () => answer("no", {}, 500)],
    ["pages", () => answer("<html>", { "Content-Type": "text/html" })],
    ["no-store answers", () => answer("tile", { "Cache-Control": "no-store" })],
  ])("doesn't save %s", async (_name, response) => {
    fetchMock.mockResolvedValueOnce(response());
    await load().catch(() => {});
    await settle();
    offline();
    await expect(load()).rejects.toThrow("Failed to fetch");
  });

  it("doesn't save tiles of providers that forbid it", async () => {
    const url = "https://tile.openstreetmap.org/1/2/3.png";
    fetchMock.mockResolvedValueOnce(answer("tile", { "Cache-Control": "max-age=60" }));
    await load(url);
    await settle();
    offline();
    await expect(load(url)).rejects.toThrow("Failed to fetch");
  });

  it("shows the saved copy when the network is slow, and still updates it", async () => {
    fetchMock.mockResolvedValueOnce(answer("old"));
    await load();
    await settle();
    let respond: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slow = load();
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await slow).toBe("old");
    vi.useRealTimers();
    respond(answer("new"));
    await settle();
    offline();
    expect(await load()).toBe("new");
  });

  it("works without storage", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("denied");
      },
    });
    fetchMock.mockImplementation(async () => answer("tile"));
    expect(await load()).toBe("tile");
  });

  it("deletes the least recently used tiles over the limit", async () => {
    // A 100 MB quota allows 10 MB
    fetchMock.mockImplementation(async () => answer(new Uint8Array(3 * MB)));
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    for (const name of ["a", "b", "c"]) {
      await load(`https://tiles.example.com/${name}`);
      await settle();
      vi.advanceTimersByTime(3600_000);
    }
    offline();
    await load("https://tiles.example.com/a"); // used again, so b is now the oldest
    await settle();
    fetchMock.mockImplementation(async () => answer(new Uint8Array(3 * MB)));
    vi.advanceTimersByTime(3600_000);
    await load("https://tiles.example.com/d");
    await settle();
    offline();
    await expect(load("https://tiles.example.com/b")).rejects.toThrow("Failed to fetch");
    for (const name of ["a", "c", "d"]) {
      expect(await load(`https://tiles.example.com/${name}`)).toHaveLength(3 * MB);
    }
  });

  it("forgets everything when cleared", async () => {
    fetchMock.mockResolvedValueOnce(answer("tile", { "Cache-Control": "max-age=60" }));
    await load();
    await settle();
    await cache.clearMapCache();
    offline();
    await expect(load()).rejects.toThrow("Failed to fetch");
  });

  it("tells when something is saved and when it is cleared", async () => {
    const listener = vi.fn();
    const unsubscribe = cache.subscribeSavedMaps(listener);
    await settle();
    expect(cache.hasSavedMaps()).toBe(false);
    fetchMock.mockImplementation(async () => answer("tile"));
    await load();
    await settle();
    expect(cache.hasSavedMaps()).toBe(true);
    await cache.clearMapCache();
    expect(cache.hasSavedMaps()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("doesn't save downloads that started before clearing, but later ones", async () => {
    let respond: (response: Response) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );
    const early = load();
    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    await cache.clearMapCache();
    respond(answer("early"));
    expect(await early).toBe("early");
    await settle();
    expect(cache.hasSavedMaps()).toBe(false);
    fetchMock.mockResolvedValueOnce(answer("later"));
    await load();
    await settle();
    offline();
    expect(await load()).toBe("later");
  });

  it("reports when clearing fails", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("denied");
      },
    });
    await expect(cache.clearMapCache()).rejects.toThrow("denied");
  });

  it("knows what an earlier visit saved", async () => {
    fetchMock.mockResolvedValueOnce(answer("tile"));
    await load();
    await settle();
    vi.resetModules();
    cache = await import("./mapCache");
    expect(cache.hasSavedMaps()).toBe(false);
    cache.subscribeSavedMaps(() => {});
    await settle();
    expect(cache.hasSavedMaps()).toBe(true);
  });
});
