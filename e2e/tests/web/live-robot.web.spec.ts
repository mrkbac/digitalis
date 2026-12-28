// SPDX-License-Identifier: MPL-2.0

import { FrameLocator, Page, expect, test } from "@playwright/test";
import * as path from "path";
import { build, preview, type PreviewServer } from "vite";

/**
 * The simulated robot of "Try a live robot", in the app and as another site's own robot: that page
 * runs it and shows it with the published `@foxglove/embed` package.
 */

const ROOT = path.resolve(__dirname, "../../..");

const panel = (view: FrameLocator | Page, type: string) =>
  view.getByTestId(new RegExp(`panel-mouseenter-container ${type}`));

/** Pushes the joystick forward. */
async function pushStick(page: Page, view: FrameLocator | Page): Promise<void> {
  const teleop = panel(view, "Teleop");
  const box = (await teleop.getByRole("img").first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 8, { steps: 4 });
  await expect(teleop).toContainText(/linear\.?x 0\.\d/);
}

test("opens a robot to drive from the start page", { tag: "@smoke" }, async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try a live robot" }).click();
  await expect(page.getByTestId("player-status-pill")).toHaveAttribute("aria-label", "Live");
  await expect(panel(page, "Gauge")).toContainText(/6\d\.\d/, { timeout: 15_000 });
  await pushStick(page, page);
  await page.mouse.up();
});

test.describe("in another site's page", { tag: "@smoke" }, () => {
  let server: PreviewServer;

  test.beforeAll(async () => {
    const outDir = test.info().outputPath("host");
    const config = {
      configFile: false as const,
      logLevel: "warn" as const,
      root: path.join(ROOT, "e2e/fixtures/embed-robot"),
      build: { outDir, emptyOutDir: true },
      preview: { port: 0, host: "127.0.0.1" },
    };
    await build({
      ...config,
      resolve: {
        alias: {
          "@digitalis/suite-base": path.join(ROOT, "packages/suite-base/src"),
          "@foxglove/embed": path.join(ROOT, "packages/suite-base/node_modules/@foxglove/embed"),
        },
      },
    });
    server = await preview(config);
  });
  test.afterAll(async () => {
    await server.close();
  });

  test("shows and drives the page's own robot", async ({ page, baseURL }) => {
    const src = encodeURIComponent(`${baseURL}/embed`);
    await page.goto(`${server.resolvedUrls!.local[0]}?src=${src}`);
    const viewer = page.frameLocator("iframe");
    const state = panel(viewer, "RawMessages");
    await expect(state).toContainText("DRIVING", { timeout: 15_000 });

    // The robot says itself that it is driven by hand, and later that it went back to work
    await pushStick(page, viewer);
    await expect(state).toContainText("MANUAL");
    await page.mouse.up();
    await expect(state).toContainText("DRIVING", { timeout: 15_000 });
    await expect(page).toHaveTitle("A page with a robot of its own");
  });
});
