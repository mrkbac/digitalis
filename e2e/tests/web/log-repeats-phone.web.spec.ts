// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const REPEATS = 1234;
const LONG = "Waiting for the camera driver to answer, trying again in one second";

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.Log",
    encoding: "jsonschema",
    data: encode({ type: "object" }),
  });
  const channelId = await writer.registerChannel({
    topic: "/log",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  const messages = [
    { level: 2, message: "Started" },
    ...Array.from({ length: REPEATS }, () => ({ level: 3, message: LONG })),
    { level: 4, message: "Camera lost" },
  ];
  for (const [i, message] of messages.entries()) {
    const time = 1_000_000_000n + BigInt(i) * 10_000_000n;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime: time,
      publishTime: time,
      data: encode({
        timestamp: { sec: Number(time / 1_000_000_000n), nsec: Number(time % 1_000_000_000n) },
        name: "/camera",
        ...message,
      }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

test(
  "on a phone, repeated log messages are one line that expands into each of them",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    // Given a recording with one message repeated many times
    const layout = {
      configById: { "RosOut!a": {} },
      globalVariables: {},
      userNodes: {},
      playbackConfig: { speed: 1 },
      layout: "RosOut!a",
    };
    await page.route("**/log-layout.json", async (route) => {
      await route.fulfill({ json: layout });
    });
    const layoutUrl = encodeURIComponent("http://localhost:8080/log-layout.json");
    await page.goto(`/?layoutUrl=${layoutUrl}`);
    await page.locator("[data-puppeteer-file-upload]").setInputFiles({
      name: "log.mcap",
      mimeType: "application/octet-stream",
      buffer: await createRecording(),
    });

    // Then it is one line with its count, and the count of messages is still that of all
    const rows = page.getByTestId("scrollable-list").getByRole("listitem");
    await expect(rows).toHaveCount(3);
    await expect(page.getByTestId("filter-count")).toHaveText(
      (REPEATS + 2).toLocaleString("en-US"),
    );
    const repeated = rows.filter({ hasText: LONG });
    const collapsedBox = (await repeated.boundingBox())!;

    // When its count is tapped
    await repeated.getByRole("button", { name: "Show each repeat (1,234)" }).tap();

    // Then each message has its line, and the first line didn't move
    await expect(rows.first()).toHaveAttribute("aria-setsize", String(REPEATS + 2));
    expect(await rows.nth(1).boundingBox()).toEqual(collapsedBox);

    // And a line far down folds them back, with the one line in view
    await page.getByTestId("scrollable-list").evaluate((element) => {
      element.scrollTop = element.scrollHeight / 2;
    });
    const fold = rows.getByRole("button", { name: "Group repeats again (1,234)" });
    await expect(rows.first()).not.toHaveAttribute("aria-posinset", "1");
    await fold.nth(5).tap();
    await expect(rows).toHaveCount(3);
    await expect(repeated).toBeInViewport({ ratio: 1 });

    // And jumping through the problems counts the repeated one once
    const next = page.getByRole("button", { name: "Next warning or error" });
    await page.getByText("Started").tap();
    await next.tap();
    await expect(repeated.locator("> div")).toHaveClass(/current/);
    await next.tap();
    await expect(rows.last().locator("> div")).toHaveClass(/current/);
  },
);
