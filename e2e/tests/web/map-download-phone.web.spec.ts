// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const NUMBER = { type: "number" };
const SCHEMA = {
  type: "object",
  properties: { latitude: NUMBER, longitude: NUMBER, altitude: NUMBER },
};
const FIXES = 200;
const START_SEC = 1_700_000_000;

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.LocationFix",
    encoding: "jsonschema",
    data: encode(SCHEMA),
  });
  const channelId = await writer.registerChannel({
    topic: "/gps",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (let i = 0; i < FIXES; i++) {
    // Closer together than the map draws at its zoom, so a file of the drawn points would miss some
    const time = BigInt(START_SEC + i) * 1_000_000_000n;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime: time,
      publishTime: time,
      data: encode({ latitude: 10 + i * 2e-5, longitude: 20, altitude: 5 }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

test("saves the track as GPX and the map as a picture", { tag: "@smoke" }, async ({ page }) => {
  // Given a GPS recording in the Map panel, without a background map
  const layout = {
    configById: {
      "map!a": {
        layers: [],
        center: { lat: 10, lon: 20 },
        zoomLevel: 15,
        topicColors: { "/gps": "#ff0000" },
        topicStyles: { "/gps": { pointSize: 20 } },
      },
    },
    globalVariables: {},
    userNodes: {},
    playbackConfig: { speed: 1 },
    layout: "map!a",
  };
  await page.route("**/map-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/map-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "track.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();

  // When the track has loaded and GPX is picked
  const item = page.getByRole("menuitem", { name: "Download as GPX" });
  await expect(async () => {
    // The menu reads what is available when it opens
    if (await item.isVisible()) {
      await page.keyboard.press("Escape");
      await expect(item).toBeHidden();
    }
    await page.getByRole("button", { name: "More" }).first().tap();
    await expect(item).toBeEnabled({ timeout: 500 });
  }).toPass();
  const downloading = page.waitForEvent("download");
  await item.tap();
  const download = await downloading;

  // Then the file has every fix with its time and altitude
  expect(download.suggestedFilename()).toBe("gps.gpx");
  const gpx = await readFile(await download.path(), "utf8");
  expect(gpx.match(/<trkpt /g)).toHaveLength(FIXES);
  expect(gpx).toContain(
    '<trkpt lat="10" lon="20"><ele>5</ele><time>2023-11-14T22:13:20.000Z</time></trkpt>',
  );

  // And the picture shows the red track, also away from the current position at its center
  await page.getByRole("button", { name: "More" }).first().tap();
  const saving = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Save as PNG" }).tap();
  const png = await readFile(await (await saving).path(), "base64");
  const redPixels = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const { data: pixels } = ctx.getImageData(0, 0, image.width, image.height);
    let count = 0;
    const end = Math.floor(image.height * 0.4) * image.width * 4;
    for (let i = 0; i < end; i += 4) {
      count += pixels[i] > 180 && pixels[i + 1] < 80 && pixels[i + 2] < 80 ? 1 : 0;
    }
    return count;
  }, png);
  expect(redPixels).toBeGreaterThan(500);
});
