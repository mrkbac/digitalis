/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { downloadOfflineCopy, isLimitedConnection, keepOfflineCopy } from "./offlineCopy";

const SCOPE = "https://example.com/";
const file = (name: string) => `${SCOPE}${name}`;

let cached: Set<string>;
let cacheNames: Set<string>;
let heldLocks: string[];
let deployed: { version: string | undefined; files: string[] };
let missingOnHost: Set<string>;
let registration: { scope: string; installing?: object; waiting?: object };

const fetchMock = vi.fn(async (input: URL | string) => {
  const url = String(input);
  if (url === file("asset-list.json")) {
    return Response.json(deployed);
  }
  // the host answers an unknown path with the app's page
  const type = missingOnHost.has(url) ? "text/html" : "text/javascript";
  return new Response("", { headers: { "content-type": type } });
});

beforeEach(() => {
  cached = new Set();
  cacheNames = new Set(["digitalis-offline-copy"]);
  heldLocks = [`digitalis-build:${LICHTBLICK_SUITE_VERSION ?? ""}`];
  deployed = { version: LICHTBLICK_SUITE_VERSION, files: ["a.js", "b.js"] };
  missingOnHost = new Set();
  registration = { scope: SCOPE };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("caches", {
    has: async (name: string) => cacheNames.has(name),
    open: async (name: string) => {
      cacheNames.add(name);
      return {
        keys: async () => [...cached].map((url) => ({ url })),
        put: async (url: string) => cached.add(url),
        delete: async ({ url }: { url: string }) => cached.delete(url),
      };
    },
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve(registration) },
  });
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { query: async () => ({ held: heldLocks.map((name) => ({ name })) }) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("downloadOfflineCopy", () => {
  it("downloads only what is missing and marks the copy complete", async () => {
    cacheNames.clear();
    cached.add(file("a.js"));

    await downloadOfflineCopy();

    expect([...cached]).toEqual([file("a.js"), file("b.js")]);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      file("asset-list.json"),
      file("b.js"),
    ]);
    expect(cacheNames).toContain("digitalis-offline-copy");
  });

  it("does not mark the copy complete when a file is missing on the host", async () => {
    cacheNames.clear();
    missingOnHost.add(file("b.js"));

    await downloadOfflineCopy();

    expect([...cached]).toEqual([file("a.js")]);
    expect(cacheNames).not.toContain("digitalis-offline-copy");
  });

  it("drops files of older builds", async () => {
    cached.add(file("old.js"));

    await downloadOfflineCopy();

    expect(cached).not.toContain(file("old.js"));
  });

  it("drops nothing the first time, as older windows can't show they are open", async () => {
    cacheNames.clear();
    cached.add(file("old.js"));

    await downloadOfflineCopy();

    expect(cached).toContain(file("old.js"));
  });

  it("adds the files of an update that came while it was downloading", async () => {
    const update = { version: "newer", files: ["a.js", "c.js"] };
    fetchMock.mockImplementationOnce(async () => {
      registration.waiting = {};
      const own = deployed;
      deployed = update;
      return Response.json(own);
    });

    await downloadOfflineCopy();

    expect([...cached].sort()).toEqual([file("a.js"), file("b.js"), file("c.js")]);
  });

  it("keeps files of an older build while a window still runs it", async () => {
    cached.add(file("old.js"));
    heldLocks.push("digitalis-build:older");

    await downloadOfflineCopy();

    expect(cached).toContain(file("old.js"));
  });

  it.each(["installing", "waiting"] as const)(
    "keeps the files of an update that is %s",
    async (state) => {
      cached.add(file("update.js"));
      registration[state] = {};

      await downloadOfflineCopy();

      expect(cached).toContain(file("update.js"));
    },
  );

  it("downloads a newer deployed build next to its own files", async () => {
    cached.add(file("own.js"));
    deployed = { version: "newer", files: ["c.js"] };

    await downloadOfflineCopy();

    expect([...cached]).toEqual([file("own.js"), file("c.js")]);
  });

  it("keeps the cached files when started offline", async () => {
    cached.add(file("a.js"));
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await downloadOfflineCopy();

    expect([...cached]).toEqual([file("a.js")]);
  });
});

describe("keepOfflineCopy", () => {
  it("does nothing in a browser without Web Locks", () => {
    // @ts-expect-error always there in the browsers TypeScript knows
    delete navigator.locks;

    expect(() => {
      keepOfflineCopy();
    }).not.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("isLimitedConnection", () => {
  it.each([
    { connection: undefined, expected: false },
    { connection: { type: "wifi", effectiveType: "4g" }, expected: false },
    { connection: { type: "cellular", effectiveType: "4g" }, expected: true },
    { connection: { effectiveType: "3g" }, expected: true },
    { connection: { saveData: true }, expected: true },
  ])("is $expected for $connection", ({ connection, expected }) => {
    expect(isLimitedConnection(connection)).toBe(expected);
  });
});
