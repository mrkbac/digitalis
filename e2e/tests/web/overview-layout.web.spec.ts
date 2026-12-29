// SPDX-License-Identifier: MPL-2.0

import { expect, Page, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";

const panels = async (page: Page) =>
  await page
    .getByTestId("workspace-panels")
    .locator("[data-panel-id]")
    .evaluateAll((all) => all.map((panel) => panel.getAttribute("data-panel-id")!.split("!")[0]));

test(
  "a recording opens with panels that fit it, and an own layout only gets an offer",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    // Given a new user who opens a recording of a mouse
    await page.goto("/");
    await loadFiles({ mainWindow: page, filenames: "example-2.mcap" });
    // Then its values are plotted, and the layout has nothing to save
    await expect.poll(async () => await panels(page)).toEqual(["Plot"]);
    await expect(page.getByRole("button", { name: "Show overview" })).toBeHidden();

    // When someone has a layout for something else
    await loadFiles({ mainWindow: page, filenames: "three-panels-layout.json" });
    await expect.poll(async () => await panels(page)).toEqual(["3D", "Image", "RawMessages"]);
    // Then it stays as it is until they take the offer
    await page.getByRole("button", { name: "Show overview" }).click();
    await expect.poll(async () => await panels(page)).toEqual(["Plot"]);
    await page.getByRole("tab", { name: "Layouts" }).click();
    await expect(page.getByText("three-panels-layout", { exact: true })).toBeVisible();
    // The start layout follows recordings, so the offer needs no new one
    await expect(page.getByText("Default", { exact: true })).toBeVisible();
    await expect(page.getByText("Overview", { exact: true })).toBeHidden();
  },
);
