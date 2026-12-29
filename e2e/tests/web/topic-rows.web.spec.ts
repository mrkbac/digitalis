// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const TOPICS = [
  { topic: "/status", schema: "Status" },
  {
    topic: "/camera/front/image",
    schema: "a_long_package_name.messages.CompressedImageWithMetadata",
  },
  { topic: "/a/topic/whose/name/is/longer/than/the/sidebar/is/wide", schema: "Points" },
];

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  for (const [index, { topic, schema }] of TOPICS.entries()) {
    const schemaId = await writer.registerSchema({
      name: schema,
      encoding: "jsonschema",
      data: encode({ type: "object", properties: { value: { type: "number" } } }),
    });
    const channelId = await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "json",
      metadata: new Map(),
    });
    // 2, 20 and 200 messages: their counts differ in width
    for (let sequence = 0; sequence < 2 * 10 ** index; sequence++) {
      const time = BigInt(1_000 + sequence) * 1_000_000_000n;
      await writer.addMessage({
        channelId,
        sequence,
        logTime: time,
        publishTime: time,
        data: encode({ value: sequence }),
      });
    }
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

for (const [device, use] of [
  ["a desktop", {}],
  ["a phone", phone],
] as const) {
  test.describe(`on ${device}`, () => {
    test.use(use);
    test(
      "long names don't push a topic's numbers out of line",
      { tag: "@smoke" },
      async ({ page, isMobile }) => {
        // Given topics with short and long names and schemas
        await page.goto("/");
        await page.locator("[data-puppeteer-file-upload]").setInputFiles({
          name: "rows.mcap",
          mimeType: "application/octet-stream",
          buffer: await createRecording(),
        });

        // When the topic list shows them
        const sidebar = page.getByTestId("sidebar-left");
        if (isMobile) {
          await page.getByTestId("left-sidebar-button").click();
        }
        await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
        const rows = sidebar.getByTestId("topic-row");
        await expect(rows).toHaveCount(TOPICS.length);
        await expect(
          sidebar.locator('[data-topic-stat="count"]', { hasText: "200" }),
        ).toBeVisible();

        // Then the numbers of all rows end at the same place, inside the row
        const ends = await rows.evaluateAll((elements) =>
          elements.map((row) => {
            const count = row.querySelector('[data-topic-stat="count"]')!;
            return row.getBoundingClientRect().right - count.getBoundingClientRect().right;
          }),
        );
        expect(Math.min(...ends)).toBeGreaterThan(0);
        expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1);

        // And pointing at a row or selecting it moves neither its names nor its numbers
        const row = rows.nth(1);
        const boxes = async () =>
          await row.evaluate((element) =>
            Array.from(element.querySelectorAll("[data-topic-stat], .ui-Typography"), (part) => {
              const { x, y, width } = part.getBoundingClientRect();
              return { x, y, width };
            }),
          );
        await page.mouse.move(0, 0);
        const atRest = await boxes();
        await row.click();
        await expect(row.getByRole("button", { name: "Next message" })).toBeVisible();
        expect(await boxes()).toEqual(atRest);
      },
    );
  });
}
