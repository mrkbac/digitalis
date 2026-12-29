// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";
import { LayoutManager, Sidebar } from "../../page-objects";

test(
  "pointing at a plot's legend does not change its size",
  { tag: "@regression" },
  async ({ page }) => {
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
    const boxes = async () => [await legend.boundingBox(), await series.boundingBox()];
    const before = await boxes();
    expect(before).not.toContain(null);
    await series.hover();
    await expect(page.getByTestId("add-series")).toBeVisible();
    expect(await boxes()).toEqual(before);
    // The button can be reached from the legend
    await page.getByTestId("add-series").click();
    await expect(seriesInput).toBeFocused();
  },
);
