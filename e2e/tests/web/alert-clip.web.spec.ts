// SPDX-License-Identifier: MPL-2.0

import { devices, expect, Page, test } from "@playwright/test";

import { startTestServer, TEST_TOPIC, TestServer } from "../../fixtures/live-link";

let server: TestServer;
test.beforeEach(async () => {
  server = await startTestServer();
});
test.afterEach(async () => {
  await server.close();
});

/** The server counts from 0, 20 times a second: this is 10 s after the panel subscribed. */
const LIMIT = 200;

const LAYOUT = {
  configById: {
    "Indicator!alert": {
      path: `${TEST_TOPIC}.n`,
      style: "bulb",
      fallbackColor: "#a0a0a0",
      fallbackLabel: "OK",
      rules: [
        {
          operator: "=",
          rawValue: String(LIMIT),
          color: "#ff0000",
          label: "Too hot",
          alertPause: true,
          alertClip: true,
          clipBeforeSec: 2,
          clipAfterSec: 2,
        },
      ],
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: "Indicator!alert",
};

async function openLive(page: Page, layout: object): Promise<void> {
  await page.route("**/alert-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/alert-layout.json");
  const url = encodeURIComponent(`ws://127.0.0.1:${server.port}`);
  await page.goto(`/?layoutUrl=${layoutUrl}&ds=foxglove-websocket&ds.url=${url}`);
}

async function expectPauseAndClip(page: Page): Promise<void> {
  // GIVEN a live connection
  await openLive(page, LAYOUT);
  await expect(page.getByText("OK", { exact: true }).last()).toBeVisible();

  // WHEN a single message matches the rule
  // THEN it pauses there, and the clip goes on
  await expect(page.getByText("Too hot", { exact: true }).last()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("play-button")).toHaveAccessibleName("Play");
  await expect(page.getByText(/Kept a clip of “Too hot” \(4 s\)/)).toBeVisible();

  // The clip is a recording like any other, with the alert in it
  await page.getByTestId("AppMenuButton").click();
  await page.getByRole("menuitem", { name: "Live recordings" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Clip: Too hot/ })
    .last()
    .click();
  await page.getByRole("button", { name: "Open recording" }).click();
  await expect(page.getByTestId("PlaybackTime-elapsed")).toHaveText(/ \/ 0:00:0[34]$/);
  await page.getByTestId("play-button").click();
  await expect(page.getByText("Too hot", { exact: true }).last()).toBeVisible();
}

test(
  "a live alert pauses at its message and keeps a clip",
  { tag: "@regression" },
  async ({ page }) => {
    await expectPauseAndClip(page);
  },
);

const { defaultBrowserType: _browser, isMobile: _isMobile, ...phone } = devices["Pixel 7"];
test.describe("phone", () => {
  test.use(phone);
  test(
    "a live alert pauses at its message and keeps a clip on a phone",
    { tag: "@regression" },
    async ({ page }) => {
      await expectPauseAndClip(page);
    },
  );

  test(
    "a live alert pauses and keeps a clip on a phone while another panel is shown",
    { tag: "@regression" },
    async ({ page }) => {
      // GIVEN a live connection with the indicator behind another panel
      await openLive(page, {
        ...LAYOUT,
        configById: { ...LAYOUT.configById, "RawMessages!front": { topicPath: TEST_TOPIC } },
        layout: { direction: "row", first: "RawMessages!front", second: "Indicator!alert" },
      });
      await expect(page.getByRole("tab", { name: "Raw Messages" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.getByTestId("play-button")).toHaveAccessibleName("Pause");

      // WHEN a message matches the rule
      // THEN it pauses there, says why, and keeps the clip
      await expect(page.getByText("Paused at “Too hot”")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("play-button")).toHaveAccessibleName("Play");
      await expect(page.getByText(/Kept a clip of “Too hot” \(4 s\)/)).toBeVisible();
      await page.getByRole("tab", { name: "Indicator" }).click();
      await expect(page.getByText("Too hot", { exact: true }).last()).toBeVisible();
    },
  );
});
