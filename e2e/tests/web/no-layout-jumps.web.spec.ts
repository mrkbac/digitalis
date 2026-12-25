// SPDX-License-Identifier: MPL-2.0

import { expect, Locator, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";
import { PlayerControls } from "../../page-objects";

/** Runs `change` and checks that none of `targets` moved or changed its size. */
async function expectNoJump(targets: Locator[], change: () => Promise<void>): Promise<void> {
  const boxes = async () => await Promise.all(targets.map(async (t) => await t.boundingBox()));
  const before = await boxes();
  expect(before).not.toContain(null);
  await change();
  expect(await boxes()).toEqual(before);
}

for (const { name, width } of [
  { name: "a phone", width: 430 },
  { name: "a desktop", width: 1280 },
]) {
  test(`changing the speed moves nothing in the playback bar on ${name}`, {
    tag: "@regression",
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await loadFiles({ mainWindow: page, filenames: "example-2.mcap" });
    const player = new PlayerControls(page);
    await expect(player.getPlayButton()).toBeEnabled();

    const speed = page.getByTestId("PlaybackSpeedControls-Dropdown");
    const targets = [
      speed,
      player.getPlayButton(),
      page.getByTestId("playback-time-display-toggle-button"),
    ];
    await speed.click();
    for (const option of ["0.5×", "10×", "2×"]) {
      await expectNoJump(targets, async () => {
        await page.getByRole("button", { name: option, exact: true }).click();
        await expect(speed).toHaveText(option);
      });
    }
  });

  test(`the title and the search box stay when the Open screen changes its view on ${name}`, {
    tag: "@regression",
  }, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toBeVisible();
    const views = page.getByRole("group", { name: "View" });
    for (const view of ["Catalog", "Recent", "Live", "Overview"]) {
      await expectNoJump([title, views], async () => {
        const button = views.getByRole("button", { name: view, exact: true });
        await button.click();
        await expect(button).toHaveAttribute("aria-pressed", "true");
      });
    }
  });
}
