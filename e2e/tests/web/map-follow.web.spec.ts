// SPDX-License-Identifier: MPL-2.0

import { type CDPSession, devices, expect as baseExpect, type Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

// The app and the map take many seconds to load and draw without a GPU while other tests run
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 90_000 });

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

const NUMBER = { type: "number" };
const SCHEMA = {
  type: "object",
  properties: { latitude: NUMBER, longitude: NUMBER, altitude: NUMBER },
};
const START_SEC = 1_700_000_000;
const RATE = 10;
const SECONDS = 60;

/** A robot driving east at about 11 px/s at zoom 16, and a base station that stays, south of its start. */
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
  const register = async (topic: string) =>
    await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "json",
      metadata: new Map(),
    });
  const robot = await register("/robot");
  const base = await register("/base");
  for (let i = 0; i < SECONDS * RATE; i++) {
    const time = BigInt(START_SEC) * 1_000_000_000n + BigInt((i * 1e9) / RATE);
    for (const [channelId, latitude, longitude] of [
      [robot, 0, 20 + i * 1.2e-5],
      [base, -5e-4, 20],
    ] as const) {
      await writer.addMessage({
        channelId,
        sequence: i,
        logTime: time,
        publishTime: time,
        data: encode({ latitude, longitude, altitude: 5 }),
      });
    }
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

type Point = { x: number; y: number };

/** Opens the recording in a Map panel that follows the robot (red); the base station is blue. */
async function openMap(page: Page, config: object = {}): Promise<void> {
  const style = { history: "none", accuracy: false, pointSize: 24 };
  const layout = {
    configById: {
      "map!a": {
        layers: [],
        center: { lat: 0, lon: 20 },
        zoomLevel: 16,
        showScale: false,
        followTopic: "/robot",
        topicColors: { "/robot": "#ff0000", "/base": "#0000ff" },
        topicConfig: { "/robot": style, "/base": style },
        ...config,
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
    name: "drive.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  // The canvas can be replaced while the map starts, which fails that one screenshot
  await expect(async () => {
    expect((await markers(page)).robot).toBeDefined();
  }).toPass({ timeout: 15_000 });
}

/** Where the robot and the base station are drawn, in CSS pixels from the middle of the map. */
async function markers(page: Page): Promise<{ robot?: Point; base?: Point }> {
  const png = await page.locator(".maplibregl-canvas").screenshot({ scale: "css" });
  return await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const { data: pixels } = ctx.getImageData(0, 0, width, height);
    const centroid = (channel: 0 | 2) => {
      let [x, y, n] = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + channel] > 200 && pixels[i + 1] < 60 && pixels[i + 2 - channel] < 60) {
          x += (i / 4) % width;
          y += Math.floor(i / 4 / width);
          n++;
        }
      }
      return n > 30 ? { x: x / n - width / 2, y: y / n - height / 2 } : undefined;
    };
    return { robot: centroid(0), base: centroid(2) };
  }, png.toString("base64"));
}

async function middle(page: Page): Promise<Point> {
  const box = (await page.locator(".maplibregl-canvas").boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A slow machine draws the robot a few positions after the map moved, hence the slack. */
async function expectCentered(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const { robot } = await markers(page);
      return robot ? Math.hypot(robot.x, robot.y) : Infinity;
    })
    .toBeLessThan(25);
}

const recenter = (page: Page) => page.getByRole("button", { name: "Re-center" });

test("panning pauses following until Re-center is clicked", { tag: "@smoke" }, async ({ page }) => {
  // Given a playing recording, followed in the Map panel
  await openMap(page);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expectCentered(page);
  await expect(recenter(page)).toBeDisabled();

  // When the map is dragged down
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 120, { steps: 8 });
  // Long enough that the map doesn't keep gliding once let go
  await page.waitForTimeout(300);
  await page.mouse.up();

  // Then it stays there while the robot drives on
  await expect(recenter(page)).toBeEnabled();
  const before = await markers(page);
  await page.waitForTimeout(1000);
  const after = await markers(page);
  expect(before.robot!.y).toBeGreaterThan(100);
  expect(after.base!.x).toBeCloseTo(before.base!.x, 0);
  expect(after.base!.y).toBeCloseTo(before.base!.y, 0);
  expect(after.robot!.x - before.robot!.x).toBeGreaterThan(5);

  // And the button goes back to the robot and follows it again
  await recenter(page).click();
  await expect(recenter(page)).toBeDisabled();
  await expectCentered(page);
  await page.waitForTimeout(500);
  await expectCentered(page);
});

test("zooming keeps following around the robot", { tag: "@regression" }, async ({ page }) => {
  // Given a followed robot, with playback paused
  await openMap(page);
  await expectCentered(page);

  const before = await markers(page);

  // When zooming in with the pointer beside it
  const { x, y } = await middle(page);
  await page.mouse.move(x + 150, y + 100);
  await page.mouse.wheel(0, -300);
  await expect
    .poll(async () => (await markers(page)).base?.y)
    .toBeGreaterThan(1.3 * before.base!.y);

  // Then the robot stays in the middle
  await expectCentered(page);
  await expect(recenter(page)).toBeDisabled();
});

test.describe("on a phone", () => {
  test.use(phone);

  async function touch(cdp: CDPSession, type: "Start" | "Move" | "End", points: Point[]) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: `touch${type}`,
      touchPoints: points.map((point, id) => ({ ...point, id })),
    });
  }

  test(
    "one finger pauses following, two keep it",
    { tag: "@regression" },
    async ({ page, context }) => {
      // Given a recording, followed in the Map panel
      await openMap(page);
      const cdp = await context.newCDPSession(page);
      await expectCentered(page);
      const { x, y } = await middle(page);

      // When pinching out off the robot, with the last finger slipping as it lifts
      const at = (spread: number) => [
        { x: x + 60 - spread, y: y + 80 },
        { x: x + 60 + spread, y: y + 80 },
      ];
      const before = await markers(page);
      await touch(cdp, "Start", at(30));
      for (let spread = 32; spread <= 60; spread += 2) {
        await touch(cdp, "Move", at(spread));
        await page.waitForTimeout(16);
      }
      await touch(cdp, "End", at(60).slice(0, 1));
      await touch(cdp, "Move", [{ x: x + 3, y: y + 84 }]);
      await touch(cdp, "End", []);

      // Then the map is zoomed in and still follows
      await page.waitForTimeout(500);
      await expect(recenter(page)).toBeDisabled();
      await expectCentered(page);

      const zoomed = await markers(page);
      expect(zoomed.base!.y - zoomed.robot!.y).toBeGreaterThan(
        1.5 * (before.base!.y - before.robot!.y),
      );

      // When dragging with one finger while playing
      await page.getByRole("button", { name: "Play", exact: true }).tap();
      await touch(cdp, "Start", [{ x, y }]);
      for (let dy = 10; dy <= 120; dy += 10) {
        await touch(cdp, "Move", [{ x: x - dy / 2, y: y + dy }]);
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(300);
      await touch(cdp, "End", []);

      // Then the map stays where the finger left it
      await expect(recenter(page)).toBeEnabled();
      await page.waitForTimeout(700);
      expect((await markers(page)).robot!.y).toBeGreaterThan(100);

      // And the button follows the robot again
      await recenter(page).tap();
      await expectCentered(page);
      await expect(recenter(page)).toBeDisabled();
    },
  );
});
