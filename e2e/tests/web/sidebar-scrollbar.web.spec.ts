// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

// Headless browsers hide scrollbars, and then they take no space either
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

/**
 * GIVEN the settings of a panel, all in view
 * WHEN the window gets too short for them and the scrollbar appears
 * THEN the settings stay where they are
 */
test(
  "the scrollbar of the panel settings moves nothing",
  { tag: "@regression" },
  async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 2600 });
    await page.goto("/");
    await page.getByTestId("open-empty-workspace").click();
    await page.getByTestId("panel-settings-left").click();
    await page
      .locator(".dv-groupview")
      .first()
      .click({ position: { x: 60, y: 10 } });
    const title = page.getByTestId("sidebar-left").getByRole("textbox", { name: "Title" });
    await expect(title).toBeVisible();
    const right = async () => {
      const box = await title.boundingBox();
      return box!.x + box!.width;
    };
    const before = await right();

    await page.setViewportSize({ width: 1200, height: 400 });
    await expect
      .poll(
        async () =>
          await title.evaluate((element) => {
            let scroller: Element | null = element.parentElement;
            while (scroller && scroller.scrollHeight <= scroller.clientHeight + 100) {
              scroller = scroller.parentElement;
            }
            return scroller != undefined;
          }),
      )
      .toBe(true);
    expect(await right()).toBe(before);
  },
);
