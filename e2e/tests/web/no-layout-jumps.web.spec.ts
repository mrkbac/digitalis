// SPDX-License-Identifier: MPL-2.0

import { expect, Locator, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";
import { PlayerControls } from "../../page-objects";

/**
 * Runs `change` and checks that none of `targets` moved or changed its size by a pixel. Firefox
 * rounds the width of each glyph, so there a text's width can differ by a fraction of one.
 */
async function expectNoJump(targets: Locator[], change: () => Promise<void>): Promise<void> {
  const boxes = async () => await Promise.all(targets.map(async (t) => await t.boundingBox()));
  const before = await boxes();
  expect(before).not.toContain(null);
  await change();
  for (const [index, after] of (await boxes()).entries()) {
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(after![side] - before[index]![side]), `${side} of ${index}`).toBeLessThan(1);
    }
  }
}

for (const { name, width } of [
  { name: "a phone", width: 430 },
  { name: "a desktop", width: 1280 },
]) {
  test(
    `changing the speed moves nothing in the playback bar on ${name}`,
    {
      tag: "@regression",
    },
    async ({ page }) => {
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
      // Values between the presets, down to the slowest, which has the most digits
      const slider = page.getByRole("slider", { name: "Playback speed" });
      const sliderRoot = slider.locator("xpath=../..");
      // The popover grows while it opens; a trial click waits until the slider has its place
      await sliderRoot.click({ trial: true });
      const track = (await sliderRoot.boundingBox())!;
      for (const fraction of [0.6, 0.3, 0.1, 0.03]) {
        await expectNoJump(targets, async () => {
          const text = await speed.textContent();
          await page.mouse.click(track.x + track.width * fraction, track.y + track.height / 2);
          await expect(speed).not.toHaveText(text!);
        });
      }
      for (const option of ["0.5×", "10×", "2×"]) {
        await expectNoJump(targets, async () => {
          await page.getByRole("button", { name: option, exact: true }).click();
          await expect(speed).toHaveText(option);
        });
      }
    },
  );

  test(
    `the title and the search box stay when the Open screen changes its view on ${name}`,
    {
      tag: "@regression",
    },
    async ({ page }) => {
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
    },
  );
}
