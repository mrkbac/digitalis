// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";

/**
 * GIVEN an open recording, whose name stands in the search of the app bar
 * WHEN the user clicks beside the name
 * THEN the search opens
 * AND a click on the name opens the info of the recording instead
 */
test(
  "clicking beside the source name opens the search",
  { tag: "@regression" },
  async ({ page }) => {
    await page.goto("/");
    await loadFiles({ mainWindow: page, filenames: "custom-camera-model.mcap" });
    const center = page.getByTestId("command-center");
    const name = center.getByRole("button", { name: /^View data source info/ });
    await expect(name).toBeVisible();
    const search = page.getByRole("combobox", { name: /search|command/i });

    await center.click({ position: { x: 12, y: 16 } });
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();

    await name.click();
    await expect(search).toBeHidden();
    await expect(page.getByText("Source Info").first()).toBeVisible();
  },
);
