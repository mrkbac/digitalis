// SPDX-License-Identifier: MPL-2.0

import { expect as baseExpect, Locator, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { loadFiles } from "../../fixtures/load-files";
import { visibleBox } from "../../fixtures/visible-box";

// Software rendering on CI is slow per frame
const expect = baseExpect.configure({ timeout: 60_000 });

const TIFF_URL = "https://geotiff.test/two-colors.tif";
const ASSETS = join(__dirname, "../../fixtures/assets");

type SharedMapLayout = {
  configById: { "3D!shared": { layers: { map: { layers: unknown[] } } } };
};

/** How many pixels are green and blue, and whether green is left of blue. */
async function colors(canvas: Locator) {
  const clip = await visibleBox(canvas);
  const png = (await canvas.page().screenshot({ clip, timeout: 90_000 })).toString("base64");
  return await canvas.page().evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixel = context.getImageData(0, 0, image.width, image.height).data;
    const count = { green: 0, blue: 0 };
    const sumX = { green: 0, blue: 0 };
    for (let i = 0; i < pixel.length; i += 4) {
      const [r, g, b] = [pixel[i], pixel[i + 1], pixel[i + 2]];
      const isGreen = r < 20 && g > 100 && b < 20;
      const isBlue = r < 20 && g < 20 && b > 100;
      if (isGreen || isBlue) {
        const color = isGreen ? "green" : "blue";
        count[color]++;
        sumX[color] += (i / 4) % image.width;
      }
    }
    return {
      isVisible: count.green > 1000 && count.blue > 1000,
      isGreenLeft: sumX.green / count.green < sumX.blue / count.blue,
    };
  }, png);
}

test("shows a GeoTIFF in the Map and 3D panels", { tag: "@smoke" }, async ({ page }) => {
  test.setTimeout(180_000);
  // Green in the west, blue in the east. The edge is at 11 degrees east, 48 degrees north.
  const file = await readFile(join(ASSETS, "two-colors.tif"));
  const sharedMap = JSON.parse(
    String(await readFile(join(ASSETS, "shared-map-layout.json"))),
  ) as SharedMapLayout;
  let requests = 0;
  await page.context().route(TIFF_URL, async (route) => {
    const range = /bytes=(\d+)-(\d+)/.exec(route.request().headers().range);
    const start = Number(range?.[1]);
    const end = Math.min(Number(range?.[2]), file.length - 1);
    requests++;
    await route.fulfill({
      status: 206,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-expose-headers": "content-range",
        "content-range": `bytes ${start}-${end}/${file.length}`,
      },
      body: file.subarray(start, end + 1),
    });
  });
  const layer = {
    id: "photo",
    source: "custom",
    visible: true,
    opacity: 1,
    custom: { kind: "geotiff", url: TIFF_URL },
  };
  sharedMap.configById["3D!shared"].layers.map.layers = [layer];
  const layout = {
    ...sharedMap,
    configById: {
      ...sharedMap.configById,
      "map!photo": { center: { lat: 48, lon: 11 }, zoomLevel: 13, layers: [layer] },
    },
    layout: { first: "map!photo", second: "3D!shared", direction: "row" },
  };

  await page.goto("/");
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "geotiff-layout.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(layout)),
  });
  await loadFiles({ mainWindow: page, filenames: "shared-map.mcap" });

  for (const panel of ["Map!photo", "3D!shared"]) {
    const canvas = page
      .getByTestId(new RegExp(`^panel-mouseenter-container ${panel}$`, "i"))
      .locator("canvas.maplibregl-canvas");
    await expect(canvas).toBeVisible();
    await expect
      .poll(async () => await colors(canvas))
      .toEqual({ isVisible: true, isGreenLeft: true });
  }
  expect(requests).toBeGreaterThan(0);
});
