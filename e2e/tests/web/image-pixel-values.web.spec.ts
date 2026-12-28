// SPDX-License-Identifier: MPL-2.0

import { devices, expect, Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

import { PlayerControls } from "../../page-objects";

const WIDTH = 80;
const HEIGHT = 60;
const FRAMES = 40;
const INTEGER = { type: "integer" };
const SCHEMA = {
  type: "object",
  properties: {
    timestamp: { type: "object", properties: { sec: INTEGER, nsec: INTEGER } },
    frame_id: { type: "string" },
    width: INTEGER,
    height: INTEGER,
    encoding: { type: "string" },
    step: INTEGER,
    data: { type: "string", contentEncoding: "base64" },
  },
};

/** Every pixel of the depth image holds a different value, plus 10000 per frame */
const depthAt = (x: number, y: number, frame: number) => y * WIDTH + x + 10_000 * (frame % 6);

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.RawImage",
    encoding: "jsonschema",
    data: encode(SCHEMA),
  });
  const channelId = await writer.registerChannel({
    topic: "/depth",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (let frame = 0; frame < FRAMES; frame++) {
    const data = Buffer.alloc(WIDTH * HEIGHT * 2);
    for (let i = 0; i < WIDTH * HEIGHT; i++) {
      data.writeUInt16LE(depthAt(i % WIDTH, Math.floor(i / WIDTH), frame), i * 2);
    }
    const time = 1_000_000_000n + BigInt(frame) * 100_000_000n;
    await writer.addMessage({
      channelId,
      sequence: frame,
      logTime: time,
      publishTime: time,
      data: encode({
        timestamp: { sec: 1 + Math.floor(frame / 10), nsec: (frame % 10) * 100_000_000 },
        frame_id: "camera",
        width: WIDTH,
        height: HEIGHT,
        encoding: "16UC1",
        step: WIDTH * 2,
        data: data.toString("base64"),
      }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

/** Opens the recording in an Image panel; returns where an image pixel is on the page */
async function openImage(
  page: Page,
  { inTab = false } = {},
): Promise<(x: number, y: number) => { x: number; y: number }> {
  const layout = {
    configById: {
      // Turned clockwise and then mirrored: the image's x runs down and its y to the right
      "Image!a": { imageMode: { imageTopic: "/depth", rotation: 90, flipHorizontal: true } },
      "Tab!a": { activeTabIdx: 0, tabs: [{ title: "Camera", layout: "Image!a" }] },
    },
    globalVariables: {},
    userNodes: {},
    playbackConfig: { speed: 1 },
    layout: inTab ? "Tab!a" : "Image!a",
  };
  await page.route("**/image-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/image-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "depth.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  const box = (await canvas.boundingBox())!;
  const scale = Math.min(box.width / HEIGHT, box.height / WIDTH);
  return (x, y) => ({
    x: box.x + box.width / 2 + (y + 0.5 - HEIGHT / 2) * scale,
    y: box.y + box.height / 2 + (x + 0.5 - WIDTH / 2) * scale,
  });
}

const readDepth = async (page: Page) => Number(await page.getByTestId("pixel-value").textContent());

test.describe("on a desktop", { tag: "@smoke" }, () => {
  test("reads the depth of a pixel picked in the menu while playing", async ({ page }) => {
    // Given
    const at = await openImage(page);

    // When the mouse moves over the image and clicks it
    await page.mouse.move(at(20, 10).x, at(20, 10).y);
    await page.mouse.click(at(20, 10).x, at(20, 10).y);

    // Then nothing covers it, until a pixel's menu asks for its value
    const readout = page.getByTestId("pixel-readout");
    await expect(async () => {
      await page.keyboard.press("Escape"); // the menu of an image that was still loading
      await page.mouse.click(at(70, 50).x, at(70, 50).y, { button: "right" });
      await expect(readout).toBeHidden({ timeout: 500 });
      await page.getByRole("menuitem", { name: "Read this pixel" }).click({ timeout: 1000 });
    }).toPass();
    await expect(page.getByTestId("pixel-position")).toHaveText("x 70 y 50");
    await expect(page.getByTestId("pixel-marker")).toBeVisible();
    expect(await readDepth(page)).toBe(depthAt(70, 50, 0));
    const before = await page.getByTestId("pixel-readout").boundingBox();

    // And its value follows the recording without moving the readout
    await new PlayerControls(page).play();
    // Any later image: a slow machine can skip a certain one
    await expect.poll(async () => await readDepth(page)).toBeGreaterThan(10_000);
    expect((await readDepth(page)) % 10_000).toBe(depthAt(70, 50, 0));
    expect(await page.getByTestId("pixel-readout").boundingBox()).toEqual(before);

    // And Escape over the image closes it
    await page.mouse.move(at(20, 10).x, at(20, 10).y);
    await page.keyboard.press("Escape");
    await expect(readout).toBeHidden();
  });

  test("steps by the image clicked inside a tab", async ({ page }) => {
    // Given
    const at = await openImage(page, { inTab: true });
    const stepBy = page.getByTestId("step-by-button");
    await expect(stepBy).toHaveText(/ms/);

    // When
    await page.mouse.click(at(20, 10).x, at(20, 10).y);

    // Then
    await expect(stepBy).toHaveText("/depth");
  });
});

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

test.describe("on a phone", { tag: "@smoke" }, () => {
  test.use(phone);

  test("reads a held pixel and still pans and zooms", async ({ page }) => {
    // Given
    const at = await openImage(page);
    const readout = page.getByTestId("pixel-readout");
    const marker = page.getByTestId("pixel-marker");
    const position = page.getByTestId("pixel-position");

    const session = await page.context().newCDPSession(page);
    // Sent together and with their own times, so a slow machine doesn't turn a drag into a long press
    // or a double tap into two taps
    const touch = async (
      from: { x: number; y: number },
      events: { type: "touchStart" | "touchMove" | "touchEnd"; by?: number[] }[],
    ) => {
      const now = Date.now() / 1000;
      await Promise.all(
        events.map(async ({ type, by: [dx = 0, dy = 0] = [] }, i) => {
          await session.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: type === "touchEnd" ? [] : [{ x: from.x + dx, y: from.y + dy }],
            timestamp: now + i * 0.03,
          });
        }),
      );
    };

    const item = page.getByRole("menuitem", { name: "Read this pixel" });

    // When a pixel is held, as a tap only taps, and its menu asks for the value
    await page.touchscreen.tap(at(10, 70).x, at(10, 70).y);
    await expect(async () => {
      await page.keyboard.press("Escape"); // the menu of an image that was still loading
      await touch(at(30, 40), [{ type: "touchStart" }]);
      try {
        await expect(item).toBeVisible({ timeout: 2000 });
      } finally {
        await touch(at(30, 40), [{ type: "touchEnd" }]);
      }
      await item.tap({ timeout: 1000 });
      await expect(position).toHaveText("x 30 y 40", { timeout: 500 });
    }).toPass({ intervals: [1000] });
    await expect(item).toBeHidden(); // until it has faded out, the menu takes the touches
    expect(await readDepth(page)).toBe(depthAt(30, 40, 0));
    const center = async () => {
      const box = (await marker.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    expect((await center()).x).toBeCloseTo(at(30, 40).x, 0);
    expect((await center()).y).toBeCloseTo(at(30, 40).y, 0);

    // Then dragging moves the image with its marked pixel and picks no other
    await touch(at(10, 10), [
      { type: "touchStart" },
      { type: "touchMove", by: [20, 25] },
      { type: "touchMove", by: [40, 50] },
      { type: "touchEnd" },
    ]);
    await expect.poll(async () => Math.round((await center()).x - at(30, 40).x)).toBe(40);
    expect(Math.round((await center()).y - at(30, 40).y)).toBe(50);
    await expect(position).toHaveText("x 30 y 40");

    // And a double tap resets the view without picking a pixel
    await touch(at(10, 10), [
      { type: "touchStart" },
      { type: "touchEnd" },
      { type: "touchStart" },
      { type: "touchEnd" },
    ]);
    await expect.poll(async () => Math.round((await center()).x - at(30, 40).x)).toBe(0);
    await expect(position).toHaveText("x 30 y 40");

    // And the readout closes
    await readout.getByRole("button", { name: "Stop reading this pixel" }).tap();
    await expect(readout).toBeHidden();
    await expect(marker).toBeHidden();
  });
});
