// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const SCRIPT = `const point = { x: 1, y: 2 };

export {};
`;

test("edits a user script on a phone", { tag: "@smoke" }, async ({ page }) => {
  // Given an open script
  const layout = {
    configById: { "NodePlayground!a": { selectedNodeId: "one", autoFormatOnSave: true } },
    globalVariables: {},
    userNodes: { one: { name: "script", sourceCode: SCRIPT } },
    playbackConfig: { speed: 1 },
    layout: "NodePlayground!a",
  };
  await page.route("**/user-script-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/user-script-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.getByRole("button", { name: "Run scripts" }).tap();

  // When code is typed with the keys above the on-screen keyboard and a completion is tapped
  const lines = page.locator(".cm-content .cm-line");
  await lines.nth(1).tap();
  await page.keyboard.type("log");
  await page.getByRole("button", { name: "(", exact: true }).tap();
  await page.keyboard.type("point");
  await page.getByRole("button", { name: ".", exact: true }).tap();
  await page.getByRole("option", { name: "y" }).tap();

  // Then the code holds it, with the bracket closed, and the keyboard stays open
  await expect(lines.nth(1)).toHaveText("log(point.y)");
  await expect(page.locator(".cm-content")).toBeFocused();

  // And a list closes without closing the keyboard
  await page.getByRole("button", { name: "Command palette" }).tap();
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.getByRole("button", { name: "Close hints and lists" }).tap();
  await expect(page.getByRole("combobox")).toBeHidden();
  await expect(page.locator(".cm-content")).toBeFocused();

  // And saving tidies it
  await page.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(lines.nth(1)).toHaveText("log(point.y);");
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();

  // And the script gets its name in the row above the code
  const scriptButton = page.getByTestId("script-menu-button");
  await scriptButton.tap();
  await page.getByRole("menuitem", { name: "Rename" }).tap();
  await expect(page.getByLabel("Script name")).toBeFocused();
  await page.keyboard.type("speed");
  await page.keyboard.press("Enter");
  await expect(scriptButton).toHaveText("speed");

  // And the alerts open and close with their tab
  const alerts = page.getByRole("tab", { name: "Alerts" });
  const noAlerts = page.getByText("No alerts to display.");
  await alerts.tap();
  await expect(noAlerts).toBeInViewport();
  await alerts.tap();
  await expect(noAlerts).toBeHidden();
});
