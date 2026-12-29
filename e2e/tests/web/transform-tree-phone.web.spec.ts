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
const FRAMES = [
  "map",
  "base_link",
  ...Array.from({ length: 37 }, (_unused, i) => `front_left_camera_mount_segment_${i}_link`),
  "front_left_camera_color_optical_frame_with_a_long_name",
];

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.FrameTransform",
    encoding: "jsonschema",
    data: encode(SCHEMA),
  });
  const channelId = await writer.registerChannel({
    topic: "/tf_static",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (const [i, child] of FRAMES.slice(1).entries()) {
    const time = 1_000_000_000n;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime: time,
      publishTime: time,
      data: encode({
        timestamp: { sec: 1, nsec: 0 },
        parent_frame_id: FRAMES[i],
        child_frame_id: child,
        translation: { x: 1, y: 2, z: 3 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

test(
  "shows long frame names of a deep tree in full on a phone",
  { tag: "@smoke" },
  async ({ page }) => {
    // Given a deep tree with long frame names in the Transform Tree panel
    const layout = {
      configById: { "TransformTree!a": {} },
      globalVariables: {},
      userNodes: {},
      playbackConfig: { speed: 1 },
      layout: "TransformTree!a",
    };
    await page.route("**/transform-tree-layout.json", async (route) => {
      await route.fulfill({ json: layout });
    });
    const layoutUrl = encodeURIComponent("http://localhost:8080/transform-tree-layout.json");
    await page.goto(`/?layoutUrl=${layoutUrl}`);
    await page.locator("[data-puppeteer-file-upload]").setInputFiles({
      name: "frames.mcap",
      mimeType: "application/octet-stream",
      buffer: await createRecording(),
    });

    const table = page.locator("table");
    // All frames and the header; only the rows in view are in the page
    await expect(table).toHaveAttribute("aria-rowcount", String(FRAMES.length + 1));

    // Then every name is inside the screen and not cut off, also when scrolled to the last column
    const width = page.viewportSize()!.width;
    for (const scrollLeft of [0, 10_000]) {
      await table.evaluate((element, left) => {
        element.parentElement!.scrollTo({ left, top: 0 });
      }, scrollLeft);
      for (const frame of FRAMES) {
        const name = table.getByText(frame, { exact: true });
        // Down to this row, which brings the next ones into the page
        await name.evaluate((element) => {
          const scroller = element.closest("table")!.parentElement!;
          scroller.scrollTop +=
            element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 100;
        });
        const box = (await name.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        // Wraps to a few lines at most: the indentation leaves room for the name
        expect(box.height).toBeLessThan(50);
        const cutOff = await name.evaluate((element) => element.scrollWidth - element.clientWidth);
        expect(cutOff).toBeLessThanOrEqual(0);
      }
    }

    // And the buttons below a name still set the ends of a measurement
    await table.evaluate((element) => {
      element.parentElement!.scrollTo({ left: 0, top: 0 });
    });
    const row = (frame: string) => table.locator(`tr[data-copy-name="${frame}"]`);
    await row(FRAMES[1]).getByRole("button", { name: "Measure from here" }).tap();
    await row(FRAMES[2]).getByRole("button", { name: "Measure to here" }).tap();
    await expect(page.getByText("Distance", { exact: true })).toBeVisible();
  },
);
