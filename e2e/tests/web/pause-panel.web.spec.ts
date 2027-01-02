// SPDX-License-Identifier: MPL-2.0

import { devices, expect, Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

import { startTestServer, TEST_TOPIC } from "../../fixtures/live-link";

const SECONDS = 20;
const RATE = 10;

/** `/counter` counts 10 times a second; `/once` has one message at the start */
async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "Value",
    encoding: "jsonschema",
    data: encode({ type: "object", properties: { value: { type: "number" } } }),
  });
  const channel = async (topic: string) =>
    await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "json",
      metadata: new Map(),
    });
  const counter = await channel("/counter");
  const once = await channel("/once");
  for (let i = 0; i <= SECONDS * RATE; i++) {
    const time = 1_000_000_000n + (BigInt(i) * 1_000_000_000n) / BigInt(RATE);
    const add = async (channelId: number, value: number) => {
      await writer.addMessage({
        channelId,
        sequence: i,
        logTime: time,
        publishTime: time,
        data: encode({ value }),
      });
    };
    await add(counter, i);
    if (i === 0) {
      await add(once, 42);
    }
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

const THEN = "RawMessages!then";
const NOW = "RawMessages!now";
const ONCE = "RawMessages!once";
const LAYOUT = {
  configById: {
    [THEN]: { topicPath: "/counter.value" },
    [NOW]: { topicPath: "/counter.value" },
    [ONCE]: { topicPath: "/once.value" },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: {
    direction: "row",
    children: [{ panels: [THEN] }, { panels: [NOW] }, { panels: [ONCE] }],
  },
};

const panel = (page: Page, id: string) => page.locator(`[data-panel-id="${id}"]`);
const mark = (page: Page, id: string) => panel(page, id).getByRole("button", { name: /Paused at/ });
const pause = (page: Page, id: string) =>
  panel(page, id).getByRole("button", { name: "Pause this panel" });
/** The value a panel shows, after the time of its message */
const readValue = async (page: Page, id: string) =>
  Number(/ sec\s+(\d+)/.exec(await panel(page, id).innerText())?.[1]);
const expectAbove = async (page: Page, id: string, value: number) => {
  await expect.poll(async () => await readValue(page, id)).toBeGreaterThan(value);
};

async function openRecording(page: Page): Promise<void> {
  const recording = await createRecording();
  await page.route("**/pause-layout.json", async (route) => {
    await route.fulfill({ json: LAYOUT });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/pause-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "counter.mcap",
    mimeType: "application/octet-stream",
    buffer: recording,
  });
  await expect(page.getByTestId("play-button")).toBeEnabled();
}

test(
  "a paused panel keeps its moment while the others play and seek, and then catches up",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await openRecording(page);
    await expect.poll(async () => await readValue(page, ONCE)).toBe(42);
    await page.getByTestId("play-button").click();
    await expectAbove(page, THEN, 5);

    // When two panels are paused, Then they stay, with their time, and the other one goes on
    await pause(page, THEN).click();
    await pause(page, ONCE).click();
    await expect(mark(page, THEN)).toBeVisible();
    const held = await readValue(page, THEN);
    await expectAbove(page, NOW, held + 10);
    expect(await readValue(page, THEN)).toBe(held);

    // Also over a seek
    await page.getByTestId("play-button").click();
    const slider = (await page.getByTestId("playback-slider").boundingBox())!;
    await page.mouse.click(slider.x + slider.width * 0.75, slider.y + slider.height / 2);
    await expectAbove(page, NOW, 140);
    expect(await readValue(page, THEN)).toBe(held);

    // When they go on, Then they show what the others do, also a message from long ago
    await mark(page, THEN).click();
    await expect(mark(page, THEN)).toBeHidden();
    const now = await readValue(page, NOW);
    await expect.poll(async () => await readValue(page, THEN)).toBe(now);
    await mark(page, ONCE).click();
    await expect(mark(page, ONCE)).toBeHidden();
    await expect.poll(async () => await readValue(page, ONCE)).toBe(42);

    // And after a reload nothing is paused
    await pause(page, THEN).click();
    await expect(mark(page, THEN)).toBeVisible();
    await page.reload();
    await expect(panel(page, THEN)).toBeVisible();
    await expect(mark(page, THEN)).toBeHidden();
  },
);

test(
  "a paused panel of a live source catches up, also while nothing new comes",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    const server = await startTestServer();
    try {
      await page.route("**/live-layout.json", async (route) => {
        await route.fulfill({
          json: {
            ...LAYOUT,
            configById: {
              "RawMessages!a": { topicPath: TEST_TOPIC },
              "RawMessages!b": { topicPath: TEST_TOPIC },
            },
            layout: {
              direction: "row",
              children: [{ panels: ["RawMessages!a"] }, { panels: ["RawMessages!b"] }],
            },
          },
        });
      });
      const layoutUrl = encodeURIComponent("http://localhost:8080/live-layout.json");
      const url = encodeURIComponent(`ws://localhost:${server.port}`);
      await page.goto(`/?layoutUrl=${layoutUrl}&ds=foxglove-websocket&ds.url=${url}`);
      const stamp = (id: string) => panel(page, id).getByText(/^test\.Counter @/);
      // Connecting takes a while on a busy machine
      await expect(stamp("RawMessages!a")).toBeVisible({ timeout: 15_000 });

      await pause(page, "RawMessages!a").click();
      await expect(mark(page, "RawMessages!a")).toBeVisible();
      const held = await stamp("RawMessages!a").innerText();
      const before = await stamp("RawMessages!b").innerText();
      await expect(stamp("RawMessages!b")).not.toHaveText(before);
      await expect(stamp("RawMessages!a")).toHaveText(held);

      await server.close();
      await mark(page, "RawMessages!a").click();
      await expect(mark(page, "RawMessages!a")).toBeHidden();
      await expect
        .poll(async () => await stamp("RawMessages!a").innerText())
        .toBe(await stamp("RawMessages!b").innerText());
    } finally {
      await server.close();
    }
  },
);

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

test.describe("on a phone", () => {
  test.use(phone);

  test(
    "a panel is paused in its menu and goes on with a tap on its mark",
    {
      tag: "@regression",
    },
    async ({ page }) => {
      await openRecording(page);
      await expect.poll(async () => await readValue(page, THEN)).toBe(0);
      await page.getByTestId("play-button").tap();
      await expectAbove(page, THEN, 5);

      await page.getByTestId("panel-menu").tap();
      await page.getByTestId("panel-menu-hold").tap();
      await expect(mark(page, THEN)).toBeVisible();
      const held = await readValue(page, THEN);
      await page.waitForTimeout(500);
      expect(await readValue(page, THEN)).toBe(held);
      const box = (await mark(page, THEN).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);

      await mark(page, THEN).tap();
      await expect(mark(page, THEN)).toBeHidden();
      await expectAbove(page, THEN, held + 5);
    },
  );
});
