// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { brotliCompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Server } from "./server";

describe("Server", () => {
  let folder: string;
  let server: InstanceType<typeof Server>;
  let base: string;

  beforeEach(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "digitalis-vscode-"));
    await fs.mkdir(path.join(folder, "app"));
    await fs.writeFile(path.join(folder, "app", "index.html.br"), brotliCompressSync("<p>app</p>"));
    await fs.writeFile(path.join(folder, "app", "icon.png"), "icon");
    await fs.writeFile(path.join(folder, "example.mcap"), "0123456789");
    server = new Server(path.join(folder, "app"));
    base = `http://127.0.0.1:${await server.listen(0)}`;
  });

  afterEach(async () => {
    server.close();
    await fs.rm(folder, { recursive: true });
  });

  it.each([
    ["bytes=2-4", "234", "bytes 2-4/10"],
    ["bytes=7-", "789", "bytes 7-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=8-99", "89", "bytes 8-9/10"],
    ["bytes=-99", "0123456789", "bytes 0-9/10"],
  ])("answers %s with that part of the recording", async (range, body, contentRange) => {
    const route = server.add(path.join(folder, "example.mcap"));
    const response = await fetch(`${base}${route}`, { headers: { Range: range } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(contentRange);
    expect(await response.text()).toBe(body);
  });

  it.each(["bytes=10-", "bytes=4-2", "bytes=-0", "bytes=-", "lines=1-2"])(
    "refuses %s",
    async (range) => {
      const route = server.add(path.join(folder, "example.mcap"));
      const response = await fetch(`${base}${route}`, { headers: { Range: range } });
      expect(response.status).toBe(416);
      expect(response.headers.get("content-range")).toBe("bytes */10");
    },
  );

  it("tells the size and that parts can be read", async () => {
    const response = await fetch(`${base}${server.add(path.join(folder, "example.mcap"))}`, {
      method: "HEAD",
    });
    expect(response.headers.get("content-length")).toBe("10");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
  });

  it("keeps the file's name at the end of the address", async () => {
    const name = "a&b #1 (ü)%20's?.csv";
    await fs.writeFile(path.join(folder, name), "time");
    const url = new URL(`${base}${server.add(path.join(folder, name))}`);
    expect(decodeURIComponent(url.pathname)).toMatch(new RegExp(`/${RegExp.escape(name)}$`));
    await expect((await fetch(url)).text()).resolves.toBe("time");
  });

  it("serves a recording only until it is removed", async () => {
    const route = server.add(path.join(folder, "example.mcap"));
    expect((await fetch(`${base}${route}`)).status).toBe(200);
    server.remove(route);
    expect((await fetch(`${base}${route}`)).status).toBe(404);
  });

  it("lets no other site read a recording", async () => {
    const route = server.add(path.join(folder, "example.mcap"));
    const response = await fetch(`${base}${route}`, { headers: { Origin: "https://example.com" } });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("passes a recording on a website on in parts", async () => {
    const { fetch: realFetch } = globalThis;
    const website = vi.fn<typeof fetch>(
      async () =>
        new Response("234", {
          status: 206,
          headers: { "Content-Range": "bytes 2-4/10", "Content-Length": "3" },
        }),
    );
    vi.stubGlobal("fetch", website);
    const route = server.add("https://example.com/drive.mcap");
    const response = await realFetch(`${base}${route}`, { headers: { Range: "bytes=2-4" } });
    vi.unstubAllGlobals();
    expect(website).toHaveBeenCalledWith(
      "https://example.com/drive.mcap",
      expect.objectContaining({ headers: { Range: "bytes=2-4" } }),
    );
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 2-4/10");
    expect(await response.text()).toBe("234");
  });

  it("serves the app and nothing outside its folder", async () => {
    const response = await fetch(base, { headers: { "accept-encoding": "gzip, br" } });
    expect(response.headers.get("content-encoding")).toBe("br");
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toBe("<p>app</p>");
    expect(await (await fetch(`${base}/icon.png`)).text()).toBe("icon");
    expect((await fetch(`${base}/..%2fexample.mcap`)).status).toBe(404);
    expect((await fetch(`${base}/missing.js`)).status).toBe(404);
  });

  it("unpacks the app for a client that doesn't know Brotli", async () => {
    const response = await fetch(base, { headers: { "accept-encoding": "gzip" } });
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(await response.text()).toBe("<p>app</p>");
  });

  it("takes a free port when the wanted one is in use", async () => {
    const other = new Server(path.join(folder, "app"));
    const taken = Number(new URL(base).port);
    const port = await other.listen(taken);
    other.close();
    expect(port).not.toBe(taken);
  });
});
