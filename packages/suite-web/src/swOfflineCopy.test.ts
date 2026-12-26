/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

// public/sw-offline-copy.js runs in the service worker; here `self` is the jsdom window, with
// fakes for the service worker's registration and Cache Storage.

import { OFFLINE_COPY_CACHE_NAME, RUNTIME_CACHE_NAME } from "./assetCache";

const file = (name: string) => `https://example.com/${name}`;

let stores: Map<string, Set<string>>;
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

/** Dispatches the install event and returns what it waits for. */
async function install(): Promise<void> {
  const pending: Promise<unknown>[] = [];
  self.dispatchEvent(
    Object.assign(new Event("install"), {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    }),
  );
  await Promise.all(pending);
}

function setActiveVersion(active: object | undefined) {
  Object.assign(self, { registration: { scope: "https://example.com/", active } });
}

describe("sw-offline-copy.js", () => {
  beforeAll(async () => {
    vi.stubGlobal("caches", {
      has: async (name: string) => stores.has(name),
      open: async (name: string) => {
        const urls = stores.get(name) ?? new Set();
        stores.set(name, urls);
        return {
          keys: async () => [...urls].map((url) => ({ url })),
          put: async (url: string) => urls.add(url),
        };
      },
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.assign(self, { digitalisBuildFiles: ["a.js", "b.js"] });
    // @ts-expect-error plain script without types
    await import("../public/sw-offline-copy.js");
  });

  beforeEach(() => {
    stores = new Map([
      [OFFLINE_COPY_CACHE_NAME, new Set()],
      [RUNTIME_CACHE_NAME, new Set([file("a.js")])],
    ]);
    setActiveVersion({});
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(""));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("downloads the files an update adds before it is installed", async () => {
    await install();

    expect(fetchMock.mock.calls).toEqual([[file("b.js")]]);
    expect(stores.get(RUNTIME_CACHE_NAME)).toContain(file("b.js"));
  });

  it("downloads nothing on the first install", async () => {
    setActiveVersion(undefined);

    await install();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads nothing without a complete copy", async () => {
    stores.delete(OFFLINE_COPY_CACHE_NAME);

    await install();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails the install when the connection is lost", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(install()).rejects.toThrow("Failed to fetch");
  });

  it("does not block the update when the host lacks a file", async () => {
    fetchMock.mockImplementation(
      async () => new Response("", { headers: { "content-type": "text/html" } }),
    );

    await install();

    expect(stores.get(RUNTIME_CACHE_NAME)).not.toContain(file("b.js"));
  });
});
