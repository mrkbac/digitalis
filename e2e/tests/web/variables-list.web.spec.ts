// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];

for (const [device, use] of [
  ["a desktop", {}],
  ["a phone", phone],
] as const) {
  test.describe(`on ${device}`, () => {
    test.use(use);
    test(
      "a new variable is changed by dragging its number and comes back after Delete",
      { tag: "@regression" },
      async ({ page }) => {
        // Given the variables of an empty workspace
        await page.goto("/");
        await page.getByTestId("open-empty-workspace").click();
        const sidebar = page.getByTestId("sidebar-right");
        if (!(await sidebar.isVisible())) {
          await page.getByTestId("right-sidebar-button").click();
        }
        await sidebar.getByRole("tab", { name: "Variables" }).click();

        // When a variable is added
        await sidebar.getByRole("textbox", { name: "New variable", exact: true }).fill("speed");
        await sidebar.getByRole("textbox", { name: "Value of the new variable" }).fill("25");
        await page.keyboard.press("Enter");

        // Then dragging its number to the right makes it larger, by whole numbers
        const number = sidebar.getByRole("spinbutton", { name: "speed" });
        await expect(number).toHaveValue("25");
        const { x, y, width, height } = (await number.boundingBox())!;
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2 + 40, y + height / 2, { steps: 8 });
        await page.mouse.up();
        const dragged = await number.inputValue();
        expect(Number(dragged)).toBeGreaterThan(25);
        expect(dragged).toMatch(/^\d+$/);

        // When it is deleted by mistake, Then Undo brings it back
        await sidebar.getByTestId("variable-row").hover();
        await sidebar.getByTestId("variable-action-button").click();
        await page.getByRole("menuitem", { name: "Delete variable" }).click();
        await expect(number).toBeHidden();
        await page.getByRole("button", { name: "Undo", exact: true }).click();
        await expect(number).toHaveValue(dragged);
      },
    );
  });
}
