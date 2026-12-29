// SPDX-License-Identifier: MPL-2.0

import { devices, expect, Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const TOPICS = [
  { topic: "/status", schema: "Status" },
  {
    topic: "/camera/front/image",
    schema: "a_long_package_name.messages.CompressedImageWithMetadata",
  },
  { topic: "/a/topic/whose/name/is/longer/than/the/sidebar/is/wide", schema: "Points" },
];

async function createRecording(topics = TOPICS): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  for (const [index, { topic, schema }] of topics.entries()) {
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
    for (let sequence = 0; sequence < 2 * 10 ** (index % 3); sequence++) {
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

/** Not by a wider window: the sidebar's width follows that only until it is drawn again. */
async function widenSidebar(page: Page) {
  const { x, width, y, height } = (await page.getByTestId("sidebar-left").boundingBox())!;
  await page.mouse.move(x + width + 1, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(640, y + height / 2, { steps: 5 });
  await page.mouse.up();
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
        // A panel that starts to read its topic adds a mark. A phone shows another panel.
        if (!isMobile) {
          await expect(row.getByRole("img", { name: /^Read by .+/ })).toBeVisible();
        }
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

test(
  "a double-click where the step buttons appear goes to the topic",
  { tag: "@smoke" },
  async ({ page }) => {
    // Given a topic that a panel reads, so that its step buttons work
    await page.goto("/");
    await page.locator("[data-puppeteer-file-upload]").setInputFiles({
      name: "rows.mcap",
      mimeType: "application/octet-stream",
      buffer: await createRecording(),
    });
    const sidebar = page.getByTestId("sidebar-left");
    await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
    const row = sidebar.getByTestId("topic-row").filter({ hasText: "/camera/front/image" });
    const panels = page.getByTestId(/^panel-mouseenter-container/);
    await expect(sidebar.locator('[data-topic-stat="count"]', { hasText: "200" })).toBeVisible();
    // The panels that fit the recording have to be there first, or they add to the count below
    await expect(panels).not.toHaveCount(0);
    const before = await panels.count();
    await row.dblclick({ position: { x: 40, y: 5 } });
    await expect(panels).toHaveCount(before + 1);
    const next = row.getByRole("button", { name: "Next message" });
    await expect(next).toBeEnabled();
    const box = (await next.boundingBox())!;

    // When another topic is selected and this one is double-clicked where "Next message" appears
    await sidebar.getByTestId("topic-row").filter({ hasText: "/status" }).click();
    await expect(next).toBeHidden();
    const isOnButton = page.evaluate(
      async () =>
        await new Promise<boolean>((resolve) => {
          const onDoubleClick = (event: MouseEvent) => {
            resolve((event.target as Element).closest("button") != undefined);
          };
          document.addEventListener("dblclick", onDoubleClick, { capture: true, once: true });
        }),
    );
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2, { delay: 30 });

    // Then the row gets it, and the button works right after
    expect(await isOnButton).toBe(false);
    await next.click();
    await expect(page.getByTestId("PlaybackTime-elapsed")).toContainText("0:00:01 /");
  },
);

test("a wide sidebar keeps the first topic in view", { tag: "@smoke" }, async ({ page }) => {
  // Given a long list, scrolled down
  await page.goto("/");
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "rows.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(
      Array.from({ length: 200 }, (_, i) => ({ topic: `/t${1000 + i}`, schema: "Status" })),
    ),
  });
  const sidebar = page.getByTestId("sidebar-left");
  await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
  const rows = sidebar.getByTestId("topic-row");
  await expect(rows.first()).toBeVisible();
  const list = rows.first().locator("xpath=../..");
  await list.evaluate((element) => {
    element.scrollTop = 36 * 100;
  });
  const first = async () =>
    await list.evaluate((element) => {
      const { top } = element.getBoundingClientRect();
      const row = Array.from(element.querySelectorAll('[data-testid="topic-row"]')).find(
        (candidate) => candidate.getBoundingClientRect().bottom > top + 2,
      );
      return /\/t(\d+)/.exec(row?.textContent ?? "")?.[1];
    });
  await expect.poll(first).toBe("1100");

  // When the rows get lower, Then the same topic is at the top
  await widenSidebar(page);
  await expect.poll(async () => (await rows.first().boundingBox())?.height).toBe(24);
  await expect.poll(first).toBe("1100");
});

test("topics take one line each in a wide sidebar", { tag: "@smoke" }, async ({ page }) => {
  // Given a list of topics in a sidebar of the usual width
  await page.goto("/");
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "rows.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  const sidebar = page.getByTestId("sidebar-left");
  await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
  const rows = sidebar.getByTestId("topic-row");
  await expect(rows).toHaveCount(TOPICS.length);
  const heights = async () =>
    await rows.evaluateAll((elements) => elements.map((row) => row.getBoundingClientRect().height));
  await expect.poll(heights).toEqual([36, 36, 36]);

  // When the sidebar gets wide, Then the rows get lower
  await widenSidebar(page);
  await expect.poll(heights).toEqual([24, 24, 24]);
});
