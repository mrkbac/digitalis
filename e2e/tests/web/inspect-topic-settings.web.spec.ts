// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Page, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

const NUMBER = { type: "number" };
const INTEGER = { type: "integer" };
const VECTOR = { type: "object", properties: { x: NUMBER, y: NUMBER, z: NUMBER, w: NUMBER } };
const TIME = { type: "object", properties: { sec: INTEGER, nsec: INTEGER } };
const SCHEMA = {
  type: "object",
  properties: {
    timestamp: TIME,
    frame_id: { type: "string" },
    pose: { type: "object", properties: { position: VECTOR, orientation: VECTOR } },
    point_stride: INTEGER,
    fields: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, offset: INTEGER, type: INTEGER },
      },
    },
    data: { type: "string", contentEncoding: "base64" },
  },
};
const FLOAT32 = 7;
const TOPIC = "/points";
/** Enough other topics that the clicked one's settings start outside the sidebar */
const TOPICS = [...Array.from({ length: 40 }, (_unused, i) => `/more_points/${i}`), TOPIC];

/** A wall of points through the origin, so that the middle of the view always hits one */
function wallOfPoints(): string {
  const points: number[] = [];
  for (let x = -40; x <= 40; x++) {
    for (let y = -40; y <= 40; y++) {
      points.push(x / 40, y / 40, 0);
    }
  }
  return Buffer.from(new Float32Array(points).buffer).toString("base64");
}

async function createRecording(): Promise<Buffer> {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "foxglove.PointCloud",
    encoding: "jsonschema",
    data: encode(SCHEMA),
  });
  const time = 1_000_000_000n;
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
      logTime: time,
      publishTime: time,
      data: encode({
        timestamp: { sec: 1, nsec: 0 },
        frame_id: "map",
        pose: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        point_stride: 12,
        fields: ["x", "y", "z"].map((name, i) => ({ name, offset: 4 * i, type: FLOAT32 })),
        data: wallOfPoints(),
      }),
    });
  }
  await writer.end();
  return Buffer.from(buffer.get());
}

const VIEW = {
  followTf: "map",
  cameraState: {
    distance: 3,
    perspective: true,
    phi: 0,
    thetaOffset: 0,
    target: [0, 0, 0],
    targetOffset: [0, 0, 0],
    targetOrientation: [0, 0, 0, 1],
    fovy: 45,
    near: 0.01,
    far: 5000,
  },
};

/** Selects the cloud in the middle of the first 3D panel, which has another panel beside it */
async function inspectCloud(
  page: Page,
  decayTime: number,
  { isPhone }: { isPhone: boolean } = { isPhone: false },
): Promise<void> {
  const layout = {
    configById: {
      "3D!a": { ...VIEW, topics: { [TOPIC]: { visible: true, pointSize: 30, decayTime } } },
      "3D!b": VIEW,
    },
    globalVariables: {},
    userNodes: {},
    playbackConfig: { speed: 1 },
    layout: { direction: "row", children: [{ panels: ["3D!a"] }, { panels: ["3D!b"] }] },
  };
  await page.route("**/inspect-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/inspect-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.locator("[data-puppeteer-file-upload]").setInputFiles({
    name: "points.mcap",
    mimeType: "application/octet-stream",
    buffer: await createRecording(),
  });
  const panel = page.locator('[data-panel-id="3D!a"]');
  await panel.getByRole("button", { name: /inspect/i }).click();
  await expect(async () => {
    const box = (await panel.locator("canvas").first().boundingBox())!;
    // Beside the frame's axes, which are in the middle
    const [x, y] = [box.x + box.width / 2 - 68, box.y + box.height / 2 + 68];
    await (isPhone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await expect(settingsIcon(page)).toBeVisible({ timeout: 1000 });
  }).toPass();
}

const settingsIcon = (page: Page) =>
  page.locator('[data-panel-id="3D!a"]').getByRole("button", { name: "Show settings" });
const topicNode = (page: Page) =>
  page.getByTestId("sidebar-left").getByTestId(`settings__nodeHeaderToggle__topics-${TOPIC}`);

async function expectTopicSettings(page: Page): Promise<void> {
  const sidebar = page.getByTestId("sidebar-left");
  // Unfolded, scrolled to and marked
  await expect(topicNode(page)).toBeInViewport({ ratio: 1 });
  await expect(topicNode(page).locator("..")).toHaveClass(/highlighted/);
  // Its fields too, although it is the last topic
  await expect(sidebar.getByText("Decay time", { exact: true })).toBeInViewport();
}

test(
  "the inspector's settings icon opens the topic's settings",
  { tag: "@smoke" },
  async ({ page }) => {
    // Given an inspected cloud, and no sidebar
    await inspectCloud(page, 0);
    const sidebar = page.getByTestId("sidebar-left");
    await page.getByTestId("left-sidebar-button").click();
    await expect(sidebar).toBeHidden();

    // When the icon is clicked, Then the sidebar opens on the topic
    await settingsIcon(page).click();
    await expectTopicSettings(page);

    // And so from another page of the sidebar
    await sidebar.getByRole("tab", { name: "Topics", exact: true }).click();
    await expect(topicNode(page)).toBeHidden();
    await settingsIcon(page).click();
    await expectTopicSettings(page);

    // And when a search hides the topic
    await sidebar.getByTestId("panel-settings-filter-input").fill("Background");
    await expect(topicNode(page)).toBeHidden();
    await settingsIcon(page).click();
    await expectTopicSettings(page);

    // And when the topic list's own filter hides it, seen folded and scrolled away
    await topicNode(page).click();
    await sidebar.getByRole("searchbox", { name: "Filter topics" }).fill("more");
    await expect(topicNode(page)).toBeHidden();
    await settingsIcon(page).click();
    await expectTopicSettings(page);

    // And a search typed after that stays
    await sidebar.getByTestId("panel-settings-filter-input").fill("Background");
    await expect(topicNode(page)).toBeHidden();
    await page.waitForTimeout(500);
    await expect(topicNode(page)).toBeHidden();
  },
);

test("the settings icon works for a cloud with decay", { tag: "@regression" }, async ({ page }) => {
  await inspectCloud(page, 5);
  await page.getByTestId("left-sidebar-button").click();
  await settingsIcon(page).click();
  await expectTopicSettings(page);
});

test.describe("on a phone", () => {
  test.use(phone);

  test("the settings icon opens the topic's settings", { tag: "@regression" }, async ({ page }) => {
    await inspectCloud(page, 0, { isPhone: true });
    await settingsIcon(page).tap();
    await expectTopicSettings(page);
  });
});

test(
  "the hover popup follows the mouse and never holds it",
  { tag: "@regression" },
  async ({ page }) => {
    await inspectCloud(page, 0);
    const box = (await page.locator('[data-panel-id="3D!a"] canvas').first().boundingBox())!;
    const popup = page.getByTestId("hover-tooltip");
    const [x, y] = [box.x + box.width / 2 - 68, box.y + box.height / 2 + 68];
    await page.mouse.move(x, y);
    await expect(popup.getByRole("row")).toHaveCount(3);

    // Long enough to be settled, then straight onto where the popup is
    await page.waitForTimeout(1000);
    const before = (await popup.boundingBox())!;
    await page.mouse.move(before.x + 5, before.y + 5);
    await expect(async () => {
      const after = await popup.boundingBox();
      expect(after?.x).not.toBe(before.x);
    }).toPass();

    await page.mouse.move(box.x + box.width / 2, box.y - 20);
    await expect(popup).toBeHidden();
  },
);
