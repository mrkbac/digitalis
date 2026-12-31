// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

// Headless browsers hide scrollbars, and then they take no space either
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

for (const { name, width } of [
  { name: "a phone", width: 430 },
  { name: "a desktop", width: 1280 },
]) {
  test(
    `recordings stay in place when a catalog's picture search answers on ${name}`,
    {
      tag: "@regression",
    },
    async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.route("**/test-catalog/catalog.json", async (route) => {
        const source = { type: "remote-file", url: "scene-1.mcap" };
        await route.fulfill({
          json: {
            version: 1,
            recordings: [{ id: "scene-1", name: "scene-1", size: 1000, source }],
            search: { url: "search" },
          },
        });
      });
      let answer = () => {};
      const isAnswered = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.route("**/test-catalog/search**", async (route) => {
        await isAnswered;
        // More than fit next to each other
        const hits = Array.from({ length: 12 }, (_, second) => ({
          recording: "scene-1",
          topic: "/CAM_FRONT",
          time: new Date(second * 1000).toISOString(),
        }));
        await route.fulfill({ json: { hits } });
      });
      await page.goto(
        `/?catalog=${encodeURIComponent(new URL("/test-catalog/catalog.json", baseURL).href)}`,
      );
      const recording = page.getByText("scene-1", { exact: true }).last();
      await expect(recording).toBeVisible();

      await page.getByPlaceholder("Search names, or what the cameras show").fill("scene");
      const pictures = page.getByRole("region", { name: "In the camera pictures" });
      await expect(pictures).toContainText("Searching");
      const before = await recording.boundingBox();
      expect(before).not.toBeNull();
      answer();
      await expect(pictures.getByRole("button")).toHaveCount(12);
      expect(await recording.boundingBox()).toEqual(before);
    },
  );
}
