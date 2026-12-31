// SPDX-License-Identifier: MPL-2.0

import { devices, expect, Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

// A 2 x 1 pixel PNG
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";

type Transform = { topic: string; parent: string; child: string; atSecond: number };

async function createRecording(transforms: Transform[] = []): Promise<Buffer> {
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
      const second = (message as { atSecond?: number }).atSecond ?? sequence;
      const time = BigInt(1_000 + second) * 1_000_000_000n;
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
  for (const transformTopic of new Set(transforms.map(({ topic }) => topic))) {
    const vector = { type: "object", properties: { x: number, y: number, z: number } };
    const frame = { type: "string" };
    await addTopic(
      transformTopic,
      {
        name: "foxglove.FrameTransform",
        properties: {
          timestamp: { type: "object", properties: { sec: number, nsec: number } },
          parent_frame_id: frame,
          child_frame_id: frame,
          translation: vector,
          rotation: { type: "object", properties: { ...vector.properties, w: number } },
        },
      },
      transforms
        .filter(({ topic }) => topic === transformTopic)
        .map(({ parent, child, atSecond }) => ({
          atSecond,
          timestamp: { sec: 1_000 + atSecond, nsec: 0 },
          parent_frame_id: parent,
          child_frame_id: child,
          translation: { x: 1, y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        })),
    );
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

async function openTopics(
  page: Page,
  { isMobile, transforms = [] }: { isMobile: boolean; transforms?: Transform[] },
) {
  await page.goto("/");
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "peek.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(transforms),
  });
  if (isMobile) {
    await page.getByTestId("left-sidebar-button").click();
  }
  const sidebar = page.getByTestId("sidebar-left");
  await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
  const rows = sidebar.getByTestId("topic-row");
  await expect(rows).toHaveCount(2 + new Set(transforms.map(({ topic }) => topic)).size);
  return {
    rows,
    battery: rows.filter({ hasText: "/battery" }),
    camera: rows.filter({ hasText: "/camera" }),
  };
}

test("pointing at a topic shows it in its panel", { tag: "@smoke" }, async ({ page }) => {
  // Given a topic that a panel reads, so that its messages can be stepped through
  const { battery, camera } = await openTopics(page, { isMobile: false });
  // The panels that fit the recording open first
  await expect(page.getByTestId(/^panel-mouseenter-container/)).not.toHaveCount(0);
  await battery.dblclick({ position: { x: 5, y: 5 } });
  await page.mouse.move(700, 5);

  // When the pointer rests on it
  await battery.hover({ position: { x: 5, y: 5 } });

  // Then its values show, and follow the current time
  const peek = page.getByTestId("topic-peek");
  const panelIn = (type: string) => peek.locator(`[data-panel-id^="${type}!"]`);
  await expect(panelIn("RawMessages")).toBeVisible();
  await expect(peek).toContainText("24.5");
  await expect(peek).toContainText("ok");
  // And the panels that read it are named
  await expect(battery.getByRole("img", { name: /^Read by .+/ })).toBeVisible();
  await battery.getByRole("button", { name: "Next message" }).click();
  await expect(peek).toContainText("25.5");

  // And a camera topic shows in the Image panel
  await camera.hover({ position: { x: 5, y: 5 } });
  await expect(panelIn("Image")).toBeVisible();

  // When the pointer leaves the list, Then it goes away
  await page.mouse.move(700, 5);
  await expect(peek).toBeHidden();

  // When it goes from the card to a part of the list without a topic, Then it goes away too
  await camera.hover({ position: { x: 5, y: 5 } });
  await peek.hover();
  const row = (await battery.boundingBox())!;
  const lastRow = (await camera.boundingBox())!;
  await page.mouse.move(row.x + 5, lastRow.y + 3 * lastRow.height, { steps: 5 });
  await expect(peek).toBeHidden();

  // When the list changes below the pointer, Then no other topic's values stay beside the row
  await page.getByTestId("sidebar-left").getByRole("textbox").first().focus();
  await battery.hover({ position: { x: 5, y: 5 } });
  await expect(peek).toContainText("voltage");
  await page.keyboard.type("camera");
  await expect(battery).toBeHidden();
  await expect(peek.filter({ hasText: "voltage" })).toHaveCount(0);
});

test("the peeked panel can be used and pinned", { tag: "@smoke" }, async ({ page }) => {
  const { battery } = await openTopics(page, { isMobile: false });
  const panels = page.locator('[data-panel-id]:not([data-panel-id$="!one-off"])');
  await expect(panels).not.toHaveCount(0);
  const peek = page.getByTestId("topic-peek");
  await battery.hover({ position: { x: 5, y: 5 } });
  await expect(peek).toContainText("24.5");

  // When the pointer goes into the card and on to a list its panel opens, Then the card stays
  await peek.getByText("24.5").hover();
  await peek.getByRole("combobox").first().fill("/battery.");
  const option = page.getByRole("option", { name: "voltage" });
  await option.hover();
  await page.waitForTimeout(500);
  await expect(option).toBeVisible();
  await expect(peek).toBeVisible();
  await option.click();
  await expect(option).toBeHidden();
  await expect(peek).toContainText("24.5");

  // When it is pinned, Then the card closes and the panel is in the layout
  const count = await panels.count();
  await peek.hover();
  await peek.getByRole("button", { name: "Pin to layout" }).click();
  await expect(peek).toBeHidden();
  await expect(panels).toHaveCount(count + 1);
});

test(
  "a transform topic shows the whole tree and marks its frames",
  { tag: "@smoke" },
  async ({ page }) => {
    // Given two nodes that share /tf: its last message knows only one of their frames
    const { rows } = await openTopics(page, {
      isMobile: false,
      transforms: [
        { topic: "/tf_static", parent: "base_link", child: "camera", atSecond: 0 },
        { topic: "/tf", parent: "map", child: "odom", atSecond: 0 },
        { topic: "/tf", parent: "odom", child: "base_link", atSecond: 0 },
      ],
    });
    await expect(page.getByTestId(/^panel-mouseenter-container/)).not.toHaveCount(0);

    // When the pointer rests on it
    await rows
      .filter({ has: page.locator('[data-topic="/tf"]') })
      .hover({ position: { x: 5, y: 5 } });

    // Then the tree is complete, although only /tf was pointed at
    const peek = page.getByTestId("topic-peek");
    await expect(peek.locator('[data-panel-id^="TransformTree!"]')).toBeVisible();
    await expect(peek.locator("tr[data-copy-name]")).toHaveCount(4);
    await expect(peek).toContainText("2 of 3 frames from this topic");
    // And nothing in it can be changed
    await peek.getByText("camera").click();
    await expect(page.getByTestId("offset-editor")).toHaveCount(0);

    // And a double-click still opens 3D, while Transform Tree is offered too
    await rows
      .filter({ has: page.locator('[data-topic="/tf"]') })
      .click({ button: "right", position: { x: 5, y: 5 } });
    await expect(page.getByRole("menuitem", { name: "3D" })).toContainText("Double-click");
    await expect(page.getByRole("menuitem", { name: "Transform Tree" })).toBeVisible();
  },
);

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

test.describe("on a phone", () => {
  test.use(phone);
  test("tapping a topic shows it in its panel", { tag: "@smoke" }, async ({ page }) => {
    // Given
    const { battery, camera } = await openTopics(page, { isMobile: true });

    // When / Then: a tap shows it, a tap on another topic shows that one, a second tap ends it
    const peek = page.getByTestId("topic-peek");
    await battery.tap({ position: { x: 20, y: 10 } });
    await expect(peek).toContainText("24.5");
    // Its panel can be used: a tap in it doesn't close it, nor reach the topic below
    await peek.getByRole("button", { name: "Next message" }).tap();
    await expect(peek).toContainText("25.5");
    await peek.getByRole("button", { name: "Close" }).tap();
    await expect(peek).toBeHidden();
    await page.waitForTimeout(300);
    await expect(peek).toBeHidden();
    await camera.tap({ position: { x: 20, y: 10 } });
    await expect(peek.locator('[data-panel-id^="Image!"]')).toBeVisible();
    await camera.tap({ position: { x: 20, y: 10 } });
    await expect(peek).toBeHidden();
    await battery.tap({ position: { x: 20, y: 10 } });
    await expect(peek).toContainText("25.5");
    await battery.tap({ position: { x: 20, y: 10 } });
    await expect(peek).toBeHidden();
  });
});
