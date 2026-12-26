/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { downloadOfflineCopy, isLimitedConnection } from "./offlineCopy";

const SCOPE = "https://example.com/";
const file = (name: string) => `${SCOPE}${name}`;

let cached: Set<string>;
let openedCaches: string[];
let heldLocks: string[];
let deployed: { version: string | undefined; files: string[] };
let missingOnHost: Set<string>;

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
  openedCaches = [];
  heldLocks = [`digitalis-build:${LICHTBLICK_SUITE_VERSION ?? ""}`];
  deployed = { version: LICHTBLICK_SUITE_VERSION, files: ["a.js", "b.js"] };
  missingOnHost = new Set();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("caches", {
    open: async (name: string) => {
      openedCaches.push(name);
      return {
        keys: async () => [...cached].map((url) => ({ url })),
        put: async (url: string) => cached.add(url),
        delete: async ({ url }: { url: string }) => cached.delete(url),
      };
    },
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ scope: SCOPE }) },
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
    cached.add(file("a.js"));

    await downloadOfflineCopy();

    expect([...cached]).toEqual([file("a.js"), file("b.js")]);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      file("asset-list.json"),
      file("b.js"),
    ]);
    expect(openedCaches).toContain("digitalis-offline-copy");
  });

  it("does not mark the copy complete when a file is missing on the host", async () => {
    missingOnHost.add(file("b.js"));

    await downloadOfflineCopy();

    expect([...cached]).toEqual([file("a.js")]);
    expect(openedCaches).not.toContain("digitalis-offline-copy");
  });

  it("drops files of older builds", async () => {
    cached.add(file("old.js"));

    await downloadOfflineCopy();

    expect(cached).not.toContain(file("old.js"));
  });

  it("keeps files of an older build while a window still runs it", async () => {
    cached.add(file("old.js"));
    heldLocks.push("digitalis-build:older");

    await downloadOfflineCopy();

    expect(cached).toContain(file("old.js"));
  });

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
