// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const VECTOR = { type: "object", properties: { x: { type: "number" } } };
const SCHEMA = {
  type: "object",
  properties: {
    timestamp: {
      type: "object",
      properties: { sec: { type: "integer" }, nsec: { type: "integer" } },
    },
    parent_frame_id: { type: "string" },
    child_frame_id: { type: "string" },
    translation: VECTOR,
    rotation: VECTOR,
  },
};

type Transform = { topic: string; sec: number; child: string; x: number };

async function createRecording(transforms: Transform[]): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.FrameTransform",
    encoding: "jsonschema",
    data: encode(SCHEMA),
  });
  const channelIds = new Map<string, number>();
  for (const [sequence, { topic, sec, child, x }] of transforms.entries()) {
    let channelId = channelIds.get(topic);
    if (channelId == undefined) {
      channelId = await writer.registerChannel({
        topic,
        schemaId,
        messageEncoding: "json",
        metadata: new Map(),
      });
      channelIds.set(topic, channelId);
    }
    const time = BigInt(sec) * 1_000_000_000n;
    await writer.addMessage({
      channelId,
      sequence,
      logTime: time,
      publishTime: time,
      data: encode({
        timestamp: { sec, nsec: 0 },
        parent_frame_id: "base_link",
        child_frame_id: child,
        translation: { x, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

test("reads a topic only from the chosen files", { tag: "@smoke" }, async ({ page }) => {
  // Given a 9 s recording, and a file made years later that corrects one of its transforms
  const layout = {
    configById: { "TransformTree!a": {} },
    globalVariables: {},
    userNodes: {},
    playbackConfig: { speed: 1 },
    layout: "TransformTree!a",
  };
  await page.route("**/topic-files-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/topic-files-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  const mimeType = "application/octet-stream";
  await page.locator("[data-puppeteer-file-upload]").setInputFiles([
    {
      name: "recording.mcap",
      mimeType,
      buffer: await createRecording([
        { topic: "/tf_static", sec: 1_000, child: "sensor", x: 1 },
        { topic: "/tf_static", sec: 1_000, child: "lidar", x: 5 },
        { topic: "/tf", sec: 1_009, child: "wheel", x: 3 },
      ]),
    },
    {
      name: "fix.mcap",
      mimeType,
      buffer: await createRecording([
        { topic: "/tf_static", sec: 100_000_000, child: "sensor", x: 2 },
      ]),
    },
  ]);

  const frame = (name: string) => page.locator(`tr[data-copy-name="${name}"]`);
  await expect(frame("sensor")).toBeVisible();
  await expect(frame("lidar")).toBeVisible();

  const sidebar = page.getByTestId("sidebar-left");
  const choose = async (button: string, clicked: string[]) => {
    await page.getByTestId("left-sidebar-button").tap();
    await sidebar.getByRole("tab", { name: "Topics", exact: true }).tap();
    await sidebar.getByRole("button", { name: button, exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "Files with this topic" });
    await expect(dialog.getByText("Only static transforms: used from the start")).toHaveCount(1);
    for (const name of clicked) {
      await dialog.getByText(name, { exact: true }).tap();
    }
    await dialog.getByRole("button", { name: "Apply" }).tap();
    await expect(dialog).toBeHidden();
    await expect(sidebar.getByRole("button", { name: "1 of 2 files", exact: true })).toBeVisible();
    await page.getByTestId("left-sidebar-button").tap();
    await expect(sidebar).toBeHidden();
  };

  // When the topic is read from the correcting file only, Then its transform is there from the
  // start of the recording
  await choose("2 files", ["recording.mcap"]);
  await expect(frame("sensor")).toContainText("2.000");
  await expect(frame("lidar")).toBeHidden();

  // When it is read from the recording only, Then the recording's transforms are back
  await choose("1 of 2 files", ["recording.mcap", "fix.mcap"]);
  await expect(frame("sensor")).toContainText("1.000");
  await expect(frame("lidar")).toBeVisible();
});
