// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

/** 200 values a second for 4 s, above the limit in one message only, 1.505 s in. */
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
  const channelId = await writer.registerChannel({
    topic: "/value",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (let i = 0; i < 800; i++) {
    const time = 1_000_000_000n + BigInt(i) * 5_000_000n;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime: time,
      publishTime: time,
      data: encode({ value: i === 301 ? 95 : 20 }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

const LAYOUT = {
  configById: {
    "Indicator!alert": {
      path: "/value.value",
      style: "bulb",
      fallbackColor: "#a0a0a0",
      fallbackLabel: "OK",
      rules: [
        { operator: ">", rawValue: "80", color: "#ff0000", label: "Too hot", alertPause: true },
      ],
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: "Indicator!alert",
};

for (const { name, width, height } of [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 412, height: 839 },
]) {
  test(
    `an alert pauses playback at its message on a ${name}`,
    { tag: "@regression" },
    async ({ page }) => {
      // GIVEN
      await page.setViewportSize({ width, height });
      await page.route("**/alert-layout.json", async (route) => {
        await route.fulfill({ json: LAYOUT });
      });
      const layoutUrl = encodeURIComponent("http://localhost:8080/alert-layout.json");
      await page.goto(`/?layoutUrl=${layoutUrl}`);
      await page.locator("[data-puppeteer-file-upload]").setInputFiles({
        name: "alert.mcap",
        mimeType: "application/octet-stream",
        buffer: await createRecording(),
      });
      await expect(page.getByText("OK", { exact: true }).last()).toBeVisible();

      // WHEN
      const play = page.getByTestId("play-button");
      await play.click();

      // THEN it stops at the only message above the limit, and goes on from there
      await expect(page.getByText("Too hot").last()).toBeVisible();
      await expect(play).toHaveAccessibleName("Play");
      await play.click();
      await expect(page.getByText("OK", { exact: true }).last()).toBeVisible();
      await expect(play).toHaveAccessibleName("Pause");
    },
  );
}
