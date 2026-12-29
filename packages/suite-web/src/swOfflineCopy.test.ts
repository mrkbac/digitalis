/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

// public/sw-offline-copy.js runs in the service worker; here `self` is the jsdom window, with
// fakes for the service worker's registration and Cache Storage.

import { OFFLINE_COPY_CACHE_NAME, RUNTIME_CACHE_NAME } from "./assetCache";

const BUILD_FILES = ["a.js", "b.js", "c.js"];
const file = (name: string) => `https://example.com/${name}`;

let isDiskFull: boolean;
let stores: Map<string, Set<string>>;
let posted: number[];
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
      keys: async () => [...stores.keys()],
      open: async (name: string) => {
        const urls = stores.get(name) ?? new Set();
        stores.set(name, urls);
        return {
          keys: async () => [...urls].map((url) => ({ url })),
          put: async (url: string, response: Response) => {
            await response.arrayBuffer();
            if (isDiskFull) {
              throw new DOMException("Quota exceeded", "QuotaExceededError");
            }
            urls.add(url);
          },
        };
      },
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        public postMessage(percent: number) {
          posted.push(percent);
        }
      },
    );
    Object.assign(self, {
      digitalisBuildFiles: BUILD_FILES,
      digitalisFileSizes: { "a.js": 50, "b.js": 100, "c.js": 50, "main.js": 300, "old.js": 70 },
    });
    // @ts-expect-error plain script without types
    await import("../public/sw-offline-copy.js");
  });

  beforeEach(() => {
    stores = new Map([
      [OFFLINE_COPY_CACHE_NAME, new Set()],
      [RUNTIME_CACHE_NAME, new Set([file("a.js"), file("c.js")])],
    ]);
    isDiskFull = false;
    posted = [];
    setActiveVersion({});
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(""));
  });

  afterEach(() => {
    self.dispatchEvent(new Event("activate"));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("downloads the files an update adds before it is installed", async () => {
    await install();

    expect(fetchMock.mock.calls).toEqual([[file("b.js")]]);
    expect(stores.get(RUNTIME_CACHE_NAME)).toContain(file("b.js"));
  });

  it("reports the progress over its own and workbox's downloads", async () => {
    // old.js is precached already, so 400 bytes are missing: b.js and main.js
    stores.set("workbox-precache-v2-https://example.com/", new Set([file("old.js")]));
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      return new Response("x".repeat(url === file("main.js") ? 300 : 100));
    });

    await install();
    await vi.waitFor(() => {
      expect(posted.at(-1)).toBe(25);
    });
    // as workbox does, in its own install listener
    await (await self.fetch(new Request(file("main.js")))).text();
    await vi.waitFor(() => {
      expect(posted.at(-1)).toBe(100);
    });
    expect(posted).toEqual([...posted].sort((a, b) => a - b));

    self.dispatchEvent(new Event("activate"));
    expect(self.fetch).toBe(fetchMock);
  });

  it("reports nothing on the first install", async () => {
    setActiveVersion(undefined);

    await install();

    expect(posted).toEqual([]);
    expect(self.fetch).toBe(fetchMock);
  });

  it("downloads nothing on the first install", async () => {
    setActiveVersion(undefined);

    await install();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("recognizes a full copy that an older version left without the mark", async () => {
    stores.delete(OFFLINE_COPY_CACHE_NAME);

    await install();

    expect(stores.get(RUNTIME_CACHE_NAME)).toContain(file("b.js"));
  });

  it("downloads nothing with the data saver on", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });

    await install();

    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", {});
  });

  it("downloads nothing when only the files in use are cached", async () => {
    stores.delete(OFFLINE_COPY_CACHE_NAME);
    stores.set(RUNTIME_CACHE_NAME, new Set([file("a.js")]));

    await install();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads the new versions of the files in use without a full copy", async () => {
    const [before, after] = ["0123456789abcdef", "fedcba9876543210"];
    Object.assign(self, {
      digitalisBuildFiles: ["12", "34", "56", "78"].map((id) => `${id}.${after}.js`),
    });
    stores.delete(OFFLINE_COPY_CACHE_NAME);
    stores.set(RUNTIME_CACHE_NAME, new Set([file(`12.${before}.js`), file(`90.${before}.js`)]));

    await install();

    expect(fetchMock.mock.calls).toEqual([[file(`12.${after}.js`)]]);
    Object.assign(self, { digitalisBuildFiles: BUILD_FILES });
  });

  it("fails the install when the connection is lost", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(install()).rejects.toThrow("Failed to fetch");
  });

  it("fails the install when the connection is lost halfway through a file", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              controller.error(new TypeError("network error"));
            },
          }),
        ),
    );

    await expect(install()).rejects.toThrow("network error");
  });

  it("does not block the update when the disk is full", async () => {
    isDiskFull = true;

    await install();

    expect(stores.get(RUNTIME_CACHE_NAME)).not.toContain(file("b.js"));
  });

  it("does not block the update when the host lacks a file", async () => {
    fetchMock.mockImplementation(
      async () => new Response("", { headers: { "content-type": "text/html" } }),
    );

    await install();

    expect(stores.get(RUNTIME_CACHE_NAME)).not.toContain(file("b.js"));
  });
});
