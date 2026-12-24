// SPDX-License-Identifier: MPL-2.0

import { onRequestGet } from "../../../functions/marketplace-extension.ts";

const FOXE = "https://github.com/example/panel/releases/download/1.0.0/example.panel-1.0.0.foxe";

function mockFetch(file = new Response("foxe")) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    return input === FOXE
      ? file
      : Response.json([{ id: "example.panel", foxe: FOXE }, { id: "example.nofile" }]);
  });
}

async function get(query: string) {
  return await onRequestGet({
    request: new Request(`https://example.com/marketplace-extension${query}`),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("marketplace-extension function", () => {
  it("returns the file of a listed extension", async () => {
    mockFetch();
    const response = await get("?id=example.panel");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(await response.text()).toBe("foxe");
  });

  it.each(["", "?id=example.other", "?id=example.nofile", `?id=${encodeURIComponent(FOXE)}`])(
    "fetches nothing but the list for %j",
    async (query) => {
      const fetchMock = mockFetch();
      expect((await get(query)).status).toBe(404);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("reports a failed download", async () => {
    mockFetch(new Response(undefined, { status: 404 }));
    expect((await get("?id=example.panel")).status).toBe(502);
  });
});
