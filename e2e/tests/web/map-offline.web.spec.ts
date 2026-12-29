// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Page, test } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";

import { loadFiles } from "../../fixtures/load-files";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

/** A 1x1 PNG, which the map stretches over the tile. */
function png(color: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
    chunk("IDAT", deflateSync(Buffer.from([0, ...color]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A vector tile with one layer, a square that covers the tile. */
function vectorTile(layer: string): Buffer {
  const field = (tag: number, data: Buffer) =>
    Buffer.concat([Buffer.from([tag, data.length]), data]);
  // Move to 0,0, then lines right, down and left by 4096, in the format's zigzag varints
  const square = Buffer.from([9, 0, 0, 26, 128, 64, 0, 0, 128, 64, 255, 63, 0, 15]);
  const feature = Buffer.concat([Buffer.from([0x18, 3]), field(0x22, square)]);
  return field(
    0x1a,
    Buffer.concat([
      Buffer.from([0x78, 2]),
      field(0x0a, Buffer.from(layer)),
      field(0x12, feature),
      Buffer.from([0x28, 128, 32]),
    ]),
  );
}

/** Green tiles at zoom 10, blue ones above, as images and as vectors. The icons never arrive. */
async function startTileServer(requests: string[]): Promise<Server> {
  const server = createServer((request, response) => {
    const path = String(request.url);
    requests.push(path);
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Cache-Control", "max-age=3600");
    const color = path.startsWith("/10/") ? "green" : "blue";
    if (path.startsWith("/icons")) {
      request.socket.destroy();
    } else if (path.startsWith("/style.json")) {
      const fill = (name: string, value: string) => ({
        id: name,
        type: "fill",
        source: "tiles",
        "source-layer": name,
        paint: { "fill-color": value },
      });
      const tiles = [`http://${request.headers.host}/{z}/{x}/{y}.pbf`];
      response.end(
        JSON.stringify({
          version: 8,
          sprite: `http://${request.headers.host}/icons`,
          sources: { tiles: { type: "vector", tiles, maxzoom: 14 } },
          layers: [fill("green", "#00c800"), fill("blue", "#0000c8")],
        }),
      );
    } else if (path.includes(".pbf")) {
      response.end(vectorTile(color));
    } else {
      response.end(png(color === "green" ? [0, 200, 0] : [0, 0, 200]));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

async function openMap(page: Page, kind: "raster" | "vector", port: number, key: string) {
  const file = kind === "raster" ? "{z}/{x}/{y}.png" : "style.json";
  const url = `http://127.0.0.1:${port}/${file}?key=${key}`;
  const custom = { kind, url, tileSize: 512 };
  const layer = { id: "tiles", source: "custom", custom, opacity: 1 };
  const map = {
    center: { lat: 48, lon: 11 },
    zoomLevel: 10,
    layers: [{ ...layer, visible: true }],
  };
  await page.route("**/map-layout.json", async (route) => {
    await route.fulfill({
      json: {
        configById: { "map!a": map },
        globalVariables: {},
        userNodes: {},
        playbackConfig: { speed: 1 },
        layout: "map!a",
      },
    });
  });
  await page.goto(
    `/?layoutUrl=${encodeURIComponent("http://localhost:8080/map-layout.json")}&key=${key}`,
  );
  await loadFiles({ mainWindow: page, filenames: "example.mcap" });
}

/** The color in the middle of the map. */
async function mapColor(page: Page): Promise<string> {
  const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
  if (!box) {
    return "other"; // Still opening
  }
  // Whole pixels: WebKit blends the edge of a clip between two pixels with transparency
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const clip = { x, y, width: 4, height: 4 };
  const data = (await page.screenshot({ clip })).toString("base64");
  return await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const context = new OffscreenCanvas(1, 1).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return green > 150 && red < 80 ? "green" : blue > 150 && red < 80 ? "blue" : "other";
  }, data);
}

/** How many tiles and styles the app has saved. */
async function savedCount(page: Page): Promise<number> {
  return await page.evaluate(
    async () =>
      await new Promise<number>((resolve, reject) => {
        const opening = indexedDB.open("digitalis-map-cache");
        opening.onerror = () => {
          reject(opening.error!);
        };
        opening.onsuccess = () => {
          const count = opening.result.transaction("meta").objectStore("meta").count();
          count.onsuccess = () => {
            opening.result.close();
            resolve(count.result);
          };
        };
      }),
  );
}

for (const kind of ["raster", "vector"] as const) {
  test(
    `shows seen ${kind} map areas offline and loads the rest once back online`,
    {
      tag: "@regression",
    },
    async ({ page, context }) => {
      const requests: string[] = [];
      const server = await startTileServer(requests);
      const port = Number((server.address() as AddressInfo).port);
      const color = async () => await mapColor(page);
      const storable = (urls: string[]) => urls.filter((url) => !url.startsWith("/icons"));
      const notice = page.getByText("Offline: only map areas seen before are shown");
      // Appears 3 s after opening, over the zoom buttons
      const offer = page.getByRole("dialog").filter({ hasText: "This layout shows nothing" });
      await page.addLocatorHandler(offer, async () => {
        await offer.getByRole("button", { name: "Dismiss" }).click();
      });
      try {
        // Given a map area that was seen once
        await openMap(page, kind, port, "secret");
        await expect.poll(color, { timeout: 20_000 }).toBe("green");
        // The middle can be green before the tiles at the edges have arrived
        const unsaved = async () => {
          const saved = await savedCount(page);
          return new Set(storable(requests)).size - saved;
        };
        await expect.poll(unsaved).toBe(0);
        const seen = requests.length;

        // When the app opens again with the same API key, Then no tile downloads again
        await openMap(page, kind, port, "secret");
        await expect.poll(color, { timeout: 20_000 }).toBe("green");
        const again = storable(requests.slice(seen)).filter((url) => !url.startsWith("/style"));
        expect(again).toEqual([]);

        // When zooming in offline, Then the seen zoom level is stretched and a notice says why
        await context.setOffline(true);
        await page.getByRole("button", { name: "Zoom in" }).click();
        await page.getByRole("button", { name: "Zoom in" }).click();
        await expect(notice).toBeVisible();
        await expect.poll(color).toBe("green");

        // When the connection is back, Then the missing tiles load without touching the map
        const beforeOnline = requests.length;
        await context.setOffline(false);
        await expect(notice).toBeHidden();
        await expect.poll(color).toBe("blue");
        if (kind === "vector") {
          // Then the style's icons, which failed before, are asked for again
          const paths = () => requests.slice(beforeOnline).join(" ");
          await expect.poll(paths).toContain("/icons");
        }
      } finally {
        server.close();
      }
    },
  );
}
