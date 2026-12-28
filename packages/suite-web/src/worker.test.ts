// SPDX-License-Identifier: MPL-2.0

import worker from "./worker";

const ASSETS = { fetch: async () => new Response("app") };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("worker", () => {
  it("answers /marketplace-extension", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([]));
    const request = new Request("https://example.com/marketplace-extension?id=example.other");
    expect((await worker.fetch(request, { ASSETS })).status).toBe(404);
  });

  it("sends a frame that asks for the app to the embed page", async () => {
    const request = new Request("https://example.com/", {
      headers: { "Sec-Fetch-Dest": "iframe" },
    });
    expect((await worker.fetch(request, { ASSETS })).headers.get("Location")).toBe("/embed");
  });

  it("serves everything else from the app's files", async () => {
    const response = await worker.fetch(new Request("https://example.com/docs/plot"), { ASSETS });
    expect(await response.text()).toBe("app");
  });
});
