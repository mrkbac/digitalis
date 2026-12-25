// SPDX-License-Identifier: MPL-2.0

import { expect, Locator, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";
import { LayoutManager, PlayerControls, Sidebar } from "../../page-objects";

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
    // Values between the presets, down to the slowest, which has the most digits
    const slider = page.getByRole("slider", { name: "Playback speed" });
    const track = (await slider.locator("xpath=../..").boundingBox())!;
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

test("pointing at a plot's legend does not change its size", { tag: "@regression" }, async ({
  page,
}) => {
  await page.goto("/");
  await loadFiles({ mainWindow: page, filenames: "example-2.mcap" });
  await new Sidebar(page).openLayoutsTab();
  const layout = new LayoutManager(page);
  await layout.getCreateNewLayoutButton().click();
  await layout.selectPanel("Plot");
  await page.getByTestId("add-series").click();
  const seriesInput = page.getByPlaceholder("Field, or a message to add all its fields");
  await seriesInput.fill("mouse.clientX");
  await seriesInput.press("Enter");
  const series = page.getByTestId("plot-legend-row-path-label");
  await expect(series).toHaveText("mouse.clientX");

  const legend = page.getByTestId("plot-legend");
  await page.mouse.move(5, 5);
  await expectNoJump([legend, series], async () => {
    await series.hover();
    await expect(page.getByTestId("add-series")).toBeVisible();
  });
  // The button can be reached from the legend
  await page.getByTestId("add-series").click();
  await expect(seriesInput).toBeFocused();
});
