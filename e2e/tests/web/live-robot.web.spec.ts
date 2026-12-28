// SPDX-License-Identifier: MPL-2.0

import { FrameLocator, Page, expect, test } from "@playwright/test";
import * as path from "path";
import { build, preview, type PreviewServer } from "vite";

/**
 * The simulated robot of "Try a live robot", in the app and as another site's own robot: that page
 * runs it and shows it with the published `@foxglove/embed` package.
 */

const ROOT = path.resolve(__dirname, "../../..");

const teleop = (view: FrameLocator | Page) => view.getByTestId(/panel-mouseenter-container Teleop/);

/** Data reached the panels, and the robot follows the joystick. */
async function expectLiveRobot(page: Page, view: FrameLocator | Page): Promise<void> {
  // Values of the battery's gauge, and the robot's states
  await expect(view.getByTestId(/panel-mouseenter-container Gauge/)).toContainText(/6\d\.\d/);
  await expect(view.getByText("/camera/image/compressed").first()).toBeVisible();
  const stick = teleop(view).getByRole("img").first();
  const box = (await stick.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 8, { steps: 4 });
  await expect(teleop(view)).toContainText(/linear\.?x 0\.\d/);
  await page.mouse.up();
}

test("opens a robot to drive from the start page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try a live robot" }).click();
  await expect(page.getByTestId("player-status-pill")).toHaveAttribute("aria-label", "Live");
  await expectLiveRobot(page, page);
});

test.describe("in another site's page", () => {
  let server: PreviewServer;

  test.beforeAll(async () => {
    const outDir = test.info().outputPath("host");
    const config = {
      configFile: false as const,
      logLevel: "warn" as const,
      root: path.join(ROOT, "e2e/fixtures/embed-robot"),
      build: { outDir },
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
    await expectLiveRobot(page, page.frameLocator("iframe"));
    await expect(page).toHaveTitle("A page with a robot of its own");
  });
});
