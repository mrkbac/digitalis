// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

const TOPICS = Array.from({ length: 40 }, (_unused, i) => `/points_${String(i).padStart(2, "0")}`);
const TOPIC = TOPICS[25];

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.PointCloud",
    encoding: "jsonschema",
    data: encode({ type: "object", properties: { frame_id: { type: "string" } } }),
  });
  for (const topic of TOPICS) {
    const channelId = await writer.registerChannel({
      topic,
      schemaId,
      messageEncoding: "json",
      metadata: new Map(),
    });
    await writer.addMessage({
      channelId,
      sequence: 0,
      logTime: 1_000_000_000n,
      publishTime: 1_000_000_000n,
      data: encode({ frame_id: "map" }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

const LAYOUT = {
  configById: {
    "3D!a": {},
    "Plot!b": {
      paths: Array.from({ length: 30 }, (_unused, i) => ({
        value: `${TOPICS[i]}.frame_id`,
        enabled: true,
        timestampMethod: "receiveTime",
      })),
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: { direction: "row", children: [{ panels: ["3D!a"] }, { panels: ["Plot!b"] }] },
};

async function openRecording(page: Page): Promise<void> {
  await page.route("**/view-layout.json", async (route) => {
    await route.fulfill({ json: LAYOUT });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/view-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "points.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
}

const sidebarOf = (page: Page) => page.getByTestId("sidebar-left");
const node = (page: Page, path: string) =>
  sidebarOf(page).getByTestId(`settings__nodeHeaderToggle__${path}`);

/** Where a row is on the screen, once it stopped moving */
async function topOf(page: Page, path: string): Promise<number> {
  await expect(node(page, path)).toBeInViewport();
  return (await node(page, path).boundingBox())!.y;
}

async function expectAt(page: Page, path: string, top: number): Promise<void> {
  await expect(node(page, path)).toBeInViewport();
  await expect
    .poll(async () => Math.abs((await node(page, path).boundingBox())!.y - top))
    .toBeLessThanOrEqual(1);
}

/** Unfolds a topic far down in the 3D panel's settings, and scrolls so that it's near the top */
async function arrange3dSettings(page: Page): Promise<number> {
  const topics = node(page, "topics");
  await expect(topics).toBeVisible();
  if (!(await node(page, `topics-${TOPIC}`).isVisible())) {
    await topics.click();
  }
  await node(page, `topics-${TOPIC}`).click();
  await expect(sidebarOf(page).getByText("Point size", { exact: true })).toBeVisible();
  await node(page, `topics-${TOPIC}`).evaluate((element) => {
    element.scrollIntoView({ block: "start" });
  });
  return await topOf(page, `topics-${TOPIC}`);
}

test("each panel's settings come back as they were left", { tag: "@smoke" }, async ({ page }) => {
  // Given an unfolded topic far down in the 3D panel's settings
  await openRecording(page);
  const sidebar = sidebarOf(page);
  const select = async (id: string) => {
    const panel = page.locator(`[data-panel-id="${id}"]`);
    await panel.hover();
    await panel.getByRole("button", { name: "Panel settings" }).click();
  };
  await select("3D!a");
  const topicTop = await arrange3dSettings(page);

  // When the plot's settings show, Then they start at the top
  await select("Plot!b");
  await expect(sidebar.getByText("Plot panel", { exact: true })).toBeInViewport();

  // When a series far down is unfolded, Then both stay as they were left
  await node(page, "paths-20").click();
  await node(page, "paths-20").evaluate((element) => {
    element.scrollIntoView({ block: "center" });
  });
  const seriesTop = await topOf(page, "paths-20");
  for (let round = 0; round < 2; round++) {
    await select("3D!a");
    await expectAt(page, `topics-${TOPIC}`, topicTop);
    await expect(sidebar.getByText("Point size", { exact: true })).toBeVisible();
    await select("Plot!b");
    await expectAt(page, "paths-20", seriesTop);
  }

  // And so after another page of the sidebar
  await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
  await expect(node(page, "paths-20")).toBeHidden();
  await sidebar.getByRole("tab", { name: "Panel", exact: true }).click();
  await expectAt(page, "paths-20", seriesTop);
});

test.describe("on a phone", () => {
  test.use(phone);

  test(
    "each panel's settings come back as they were left",
    { tag: "@regression" },
    async ({ page }) => {
      await openRecording(page);
      const sidebar = sidebarOf(page);
      const panelTab = (name: string) =>
        page.getByRole("tablist", { name: "Panels" }).getByRole("tab", { name, exact: true });
      const openSettings = async () => {
        await page.getByTestId("left-sidebar-button").tap();
        await sidebar.getByRole("tab", { name: "Panel", exact: true }).tap();
      };
      await panelTab("3D").tap();
      await openSettings();
      const topicTop = await arrange3dSettings(page);

      // Another panel's settings, picked under the open sheet
      await panelTab("Plot").tap();
      await expect(sidebar.getByText("Plot panel", { exact: true })).toBeInViewport();
      await panelTab("3D").tap();
      await expectAt(page, `topics-${TOPIC}`, topicTop);

      // The sheet closed and opened again
      await page.goBack();
      await expect(sidebar).toBeHidden();
      await openSettings();
      await expectAt(page, `topics-${TOPIC}`, topicTop);
    },
  );
});
