/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { IDBFactory } from "fake-indexeddb";
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MapCache = typeof import("./mapCache");

const TILE = "https://tiles.example.com/1/2/3.pbf";
const MB = 1024 * 1024;
const fetchMock = vi.fn<typeof fetch>();
let cache: MapCache;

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
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { storage: { estimate: async () => ({ quota: 100 * MB }) } });
  vi.resetModules();
  cache = await import("./mapCache");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cacheKey", () => {
  it.each([
    ["https://a.com/1.png?key=abc&style=dark", "https://a.com/1.png?style=dark"],
    ["https://a.com/1.png?access_token=abc", "https://a.com/1.png"],
    ["https://a.com/1.png?api_key=abc&v=2", "https://a.com/1.png?v=2"],
    ["https://a.com/1.png?apiKey=abc", "https://a.com/1.png"],
    ["https://a.com/1.png?X-Amz-Signature=abc&X-Amz-Date=1", "https://a.com/1.png"],
    ["https://a.com/1.png?monkey=1&layers=a", "https://a.com/1.png?monkey=1&layers=a"],
  ])("drops credentials from %s", (url, expected) => {
    expect(cache.cacheKey(url)).toBe(expected);
  });
});

describe("isStorable", () => {
  it.each([
    ["https://tiles.openfreemap.org/planet/1/2/3.pbf", true],
    ["http://localhost:8000/1/2/3.png", true],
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
  it("shows a fresh copy without a request, also with a new API key", async () => {
    fetchMock.mockResolvedValue(answer("tile", { "Cache-Control": "max-age=60" }));
    expect(await load(`${TILE}?key=old`)).toBe("tile");
    await settle();
    expect(await load(`${TILE}?key=new`)).toBe("tile");
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
});
