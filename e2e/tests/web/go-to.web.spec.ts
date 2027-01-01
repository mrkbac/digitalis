// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

const RATE_HZ = 10;
const DURATION_SEC = 600;
/** When the percentage is 90 instead of 50, in seconds from the start */
const HIGH = [
  [100, 110],
  [300, 310],
] as const;

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "example.Battery",
    encoding: "jsonschema",
    data: encode({
      type: "object",
      properties: { percentage: { type: "number" }, second: { type: "number" } },
    }),
  });
  const channelId = await writer.registerChannel({
    topic: "/battery",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (let i = 0; i <= DURATION_SEC * RATE_HZ; i++) {
    const second = i / RATE_HZ;
    const logTime = 1_000_000_000n + (BigInt(i) * 1_000_000_000n) / BigInt(RATE_HZ);
    const isHigh = HIGH.some(([from, to]) => second >= from && second < to);
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime,
      publishTime: logTime,
      data: encode({ percentage: isHigh ? 90 : 50, second }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

async function openRecording(page: Page): Promise<void> {
  await page.route("**/go-to-layout.json", async (route) => {
    await route.fulfill({
      json: {
        configById: { "RawMessages!a": { topicPath: "/battery" } },
        globalVariables: {},
        userNodes: {},
        playbackConfig: { speed: 1 },
        layout: "RawMessages!a",
      },
    });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/go-to-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "example.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  await expect(page.getByTestId("panel-scroll-container")).toContainText("percentage");
}

/** The shown message's time from the start */
async function expectSecond(page: Page, second: number): Promise<void> {
  await expect(page.getByTestId("panel-scroll-container")).toContainText(
    new RegExp(`second\\D*${String(second).replace(".", "\\.")}(?![\\d.])`),
  );
}

test(
  "goes to a time and to where a condition becomes true",
  { tag: "@smoke" },
  async ({ page }) => {
    // Given a recording in which a value is high twice
    await openRecording(page);

    // When the shortcut opens the box and a condition is entered
    await page.keyboard.press("ControlOrMeta+g");
    const box = page.getByTestId("go-to");
    const input = box.getByRole("combobox");
    await expect(input).toBeFocused();
    await page.keyboard.type("/battery.percentage > 80");
    await page.keyboard.press("Enter");

    // Then playback is where the value first became high, and the next press finds the second time
    await expectSecond(page, 100);
    await expect(box.getByRole("status")).toContainText("Match at");
    await page.keyboard.press("Enter");
    await expectSecond(page, 300);
    await page.keyboard.press("ControlOrMeta+g");
    await expect(box.getByRole("status")).toHaveText("No match after this");
    await expectSecond(page, 300);
    await box.getByRole("button", { name: "Previous match" }).click();
    await expectSecond(page, 100);

    // When a time is entered instead
    await input.fill("8:20");
    await input.press("Enter");
    await expectSecond(page, 500);
    await input.fill("-1.5s");
    await input.press("Enter");
    await expectSecond(page, 498.5);
    await input.fill("20:00:00");
    await input.press("Enter");
    await expect(box.getByRole("status")).toHaveText("This time is outside the recording");

    // Then Escape closes the box
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
  },
);

test.describe("on a phone", () => {
  test.use(phone);

  test(
    "goes from a value in Raw Messages to where it was reached",
    { tag: "@smoke" },
    async ({ page }) => {
      await openRecording(page);

      // When the value's own action opens the box
      await page.getByTestId("panel-scroll-container").getByText("50", { exact: true }).tap();
      await page.getByRole("button", { name: /^Go to where/ }).tap();

      // Then the field is filled in, and typing replaces the condition
      const box = page.getByTestId("go-to");
      const input = box.getByRole("combobox");
      await expect(input).toHaveValue("/battery.percentage == 50");
      await expect(input).toBeFocused();
      await expect
        .poll(
          async () => await input.evaluate((element: HTMLInputElement) => element.selectionStart),
        )
        .toBe("/battery.percentage ".length);
      await page.keyboard.type("> 80");
      await expect(input).toHaveValue("/battery.percentage > 80");
      await box.getByRole("button", { name: "Next match" }).tap();
      await expectSecond(page, 100);

      // And everything is inside the screen
      const { width } = page.viewportSize()!;
      for (const button of await box.getByRole("button").all()) {
        const bounds = (await button.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      }
      // and leaves the value it found in view
      await expect(page.getByText("90", { exact: true })).toBeInViewport();
      await box.getByRole("button", { name: "Close" }).tap();
      await expect(box).toBeHidden();
    },
  );
});
