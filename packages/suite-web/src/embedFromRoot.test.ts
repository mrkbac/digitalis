// SPDX-License-Identifier: MPL-2.0

import { onRequestGet } from "../../../functions/index.ts";

async function get(headers: Record<string, string>) {
  return await onRequestGet({
    request: new Request("https://example.com/?ds=example", { headers }),
    next: async () => new Response("app"),
  });
}

describe("root function", () => {
  it("sends a frame to the embed page", async () => {
    const response = await get({ "Sec-Fetch-Dest": "iframe" });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/embed?ds=example");
  });

  it.each([{ "Sec-Fetch-Dest": "document" }, {}])("serves the app for %j", async (headers) => {
    expect(await (await get(headers as Record<string, string>)).text()).toBe("app");
  });
});
