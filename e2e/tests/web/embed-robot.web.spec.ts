// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";
import * as path from "path";
import { build, preview, type PreviewServer } from "vite";

/**
 * Another site's page that owns the connection to its robot, and shows and drives it with the
 * published `@foxglove/embed` package.
 */

const ROOT = path.resolve(__dirname, "../../..");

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
    const panel = (type: string) =>
      viewer.getByTestId(new RegExp(`panel-mouseenter-container ${type}`));
    const state = panel("RawMessages");
    await expect(state).toContainText("WORKING", { timeout: 15_000 });
    await expect(panel("Plot")).toContainText("0.5");

    // The robot says itself that it is driven by hand, and later that it went back to work
    const stick = (await panel("Teleop").getByRole("img").first().boundingBox())!;
    await page.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2);
    await page.mouse.down();
    await page.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 8, { steps: 4 });
    await expect(state).toContainText("MANUAL");
    await page.mouse.up();
    await expect(state).toContainText("WORKING", { timeout: 15_000 });
    await expect(page).toHaveTitle("A page with a robot of its own");
  });
});
