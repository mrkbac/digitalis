// SPDX-License-Identifier: MPL-2.0

import { devices, expect, Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

// A 2 x 1 pixel PNG
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const addTopic = async (
    topic: string,
    schema: { name: string; properties: object },
    messages: unknown[],
  ) => {
    const schemaId = await writer.registerSchema({
      name: schema.name,
      encoding: "jsonschema",
      data: encode({ type: "object", properties: schema.properties }),
    });
    const channelId = await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "json",
      metadata: new Map(),
    });
    for (const [sequence, message] of messages.entries()) {
      const time = BigInt(1_000 + sequence) * 1_000_000_000n;
      const data = encode(message);
      await writer.addMessage({ channelId, sequence, logTime: time, publishTime: time, data });
    }
  };
  const number = { type: "number" };
  await addTopic(
    "/battery",
    { name: "Battery", properties: { voltage: number, state: { type: "string" } } },
    Array.from({ length: 10 }, (_, i) => ({ voltage: 24.5 + i, state: "ok" })),
  );
  await addTopic(
    "/camera",
    {
      name: "foxglove.CompressedImage",
      properties: {
        frame_id: { type: "string" },
        format: { type: "string" },
        data: { type: "string", contentEncoding: "base64" },
      },
    },
    Array.from({ length: 10 }, () => ({ frame_id: "front", format: "png", data: PNG })),
  );
  await writer.end();
  return Buffer.from(buffer.get());
}

async function openTopics(page: Page, { isMobile }: { isMobile: boolean }) {
  await page.goto("/");
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "peek.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  if (isMobile) {
    await page.getByTestId("left-sidebar-button").click();
  }
  const sidebar = page.getByTestId("sidebar-left");
  await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
  const rows = sidebar.getByTestId("topic-row");
  await expect(rows).toHaveCount(2);
  return {
    battery: rows.filter({ hasText: "/battery" }),
    camera: rows.filter({ hasText: "/camera" }),
  };
}

test("pointing at a topic shows its current values", { tag: "@smoke" }, async ({ page }) => {
  // Given a topic that a panel reads, so that its messages can be stepped through
  const { battery, camera } = await openTopics(page, { isMobile: false });
  // The panels that fit the recording open first
  await expect(page.getByTestId(/^panel-mouseenter-container/)).not.toHaveCount(0);
  await battery.dblclick({ position: { x: 40, y: 5 } });
  await page.mouse.move(700, 5);

  // When the pointer rests on it
  await battery.hover({ position: { x: 40, y: 5 } });

  // Then its values show, and follow the current time
  const peek = page.getByTestId("topic-peek");
  await expect(peek).toContainText("24.5");
  await expect(peek).toContainText("ok");
  // And the panels that read it are named
  await expect(peek).toContainText("Read by");
  await expect(battery.getByRole("img", { name: /^Read by .+/ })).toBeVisible();
  await battery.getByRole("button", { name: "Next message" }).click();
  await expect(peek).toContainText("25.5");

  // And a camera topic shows its picture
  await camera.hover({ position: { x: 40, y: 5 } });
  await expect(peek).toContainText("front");
  await expect(peek.locator("canvas")).toBeVisible();

  // When the pointer leaves the list, Then it goes away
  await page.mouse.move(700, 5);
  await expect(peek).toBeHidden();

  // When the list changes below the pointer, Then no other topic's values stay beside the row
  await page.getByTestId("sidebar-left").getByRole("textbox").first().focus();
  await battery.hover({ position: { x: 40, y: 5 } });
  await expect(peek).toContainText("voltage");
  await page.keyboard.type("camera");
  await expect(battery).toBeHidden();
  await expect(peek.filter({ hasText: "voltage" })).toHaveCount(0);
});

test("a topic unfolds to its fields and their values", { tag: "@smoke" }, async ({ page }) => {
  // Given
  const { battery } = await openTopics(page, { isMobile: false });
  const panels = page.getByTestId(/^panel-mouseenter-container/);
  await expect(panels).not.toHaveCount(0);
  const sidebar = page.getByTestId("sidebar-left");

  // When a topic is unfolded, Then its fields show with their values
  await sidebar.getByRole("button", { name: "Show the fields of /battery" }).click();
  const voltage = sidebar.getByTestId("field-row").filter({ hasText: "voltage" });
  await expect(voltage).toContainText("24.5");
  await expect(sidebar.getByTestId("field-row")).toHaveCount(2);

  // And the values follow the topic's messages
  await battery.click();
  await battery.getByRole("button", { name: "Next message" }).click();
  await expect(voltage).toContainText("25.5");

  // And a double-click opens the field in a panel
  const before = await panels.count();
  // The button's tooltip lies over the field until then
  await page.mouse.move(700, 5);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await voltage.dblclick();
  await expect(panels).toHaveCount(before + 1);

  // When it is folded, Then the fields are gone
  await sidebar.getByRole("button", { name: "Show the fields of /battery" }).click();
  await expect(voltage).toBeHidden();
});

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

test.describe("on a phone", () => {
  test.use(phone);
  test("tapping a topic shows its current values", { tag: "@smoke" }, async ({ page }) => {
    // Given
    const { battery, camera } = await openTopics(page, { isMobile: true });

    // When / Then: a tap shows them, a tap on another topic shows that one, a second tap ends it
    const peek = page.getByTestId("topic-peek");
    await battery.tap({ position: { x: 60, y: 10 } });
    await expect(peek).toContainText("24.5");
    // The card lies over the other topic, which doesn't get the tap that closes it
    const { x, y } = (await camera.boundingBox())!;
    const card = (await peek.boundingBox())!;
    expect(card.y).toBeLessThan(y + 20);
    await page.touchscreen.tap(Math.max(x, card.x) + 60, y + 20);
    await expect(peek).toBeHidden();
    await page.waitForTimeout(300);
    await expect(peek).toBeHidden();
    await camera.tap({ position: { x: 60, y: 10 } });
    await expect(peek).toContainText("front");
    await camera.tap({ position: { x: 60, y: 10 } });
    await expect(peek).toBeHidden();
    await battery.tap({ position: { x: 60, y: 10 } });
    await expect(peek).toContainText("24.5");
    await battery.tap({ position: { x: 60, y: 10 } });
    await expect(peek).toBeHidden();
  });
});
