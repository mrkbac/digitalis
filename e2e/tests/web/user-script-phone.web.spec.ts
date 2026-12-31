// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Locator, type Page, test } from "@playwright/test";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const SCRIPT = `const point = { x: 1, y: 2 };

export {};
`;

async function openScript(page: Page, sourceCode: string): Promise<void> {
  const layout = {
    configById: { "NodePlayground!a": { selectedNodeId: "one", autoFormatOnSave: true } },
    globalVariables: {},
    userNodes: { one: { name: "script", sourceCode } },
    playbackConfig: { speed: 1 },
    layout: "NodePlayground!a",
  };
  await page.route("**/user-script-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/user-script-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await page.getByRole("button", { name: "Run scripts" }).tap();
}

test("edits a user script on a phone", { tag: "@smoke" }, async ({ page }) => {
  // Given an open script
  await openScript(page, SCRIPT);

  // When code is typed with the keys above the on-screen keyboard and a completion is tapped
  const lines = page.locator(".cm-content .cm-line");
  await lines.nth(1).tap();
  await page.keyboard.type("log");
  await page.getByRole("button", { name: "(", exact: true }).tap();
  await page.keyboard.type("point");
  await page.getByRole("button", { name: ".", exact: true }).tap();
  await page.getByRole("option", { name: "y", exact: true }).tap();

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
  await expect(scriptButton).toBeFocused();

  // And the alerts open and close with their tab
  const alerts = page.getByRole("tab", { name: "Alerts" });
  const noAlerts = page.getByText("No alerts to display.");
  await alerts.tap();
  await expect(noAlerts).toBeInViewport();
  await alerts.tap();
  await expect(noAlerts).toBeHidden();
});

test(
  "keeps the edited line in view when a problem shows",
  { tag: "@regression" },
  async ({ page }) => {
    // Given the cursor in the last line that is fully in view
    await openScript(page, Array.from({ length: 80 }, (_, i) => `const v${i} = ${i};`).join("\n"));
    const code = page.locator(".cm-scroller");
    const activeLine = page.locator(".cm-activeLine").first();
    await page.locator(".cm-content .cm-line").first().tap();
    const bottomOf = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.y + box.height;
    };
    const { height } = (await activeLine.boundingBox())!;
    while ((await bottomOf(code)) - (await bottomOf(activeLine)) > height * 1.5) {
      await page.keyboard.press("ArrowDown");
    }

    // When a mistake there makes the problem show above the keys
    await page.keyboard.press("End");
    await page.keyboard.type("unknown");
    await expect(page.getByRole("button", { name: /ts\(\d+\)/ })).toBeVisible();

    // Then the line moves up with it
    await expect
      .poll(async () => (await bottomOf(code)) - (await bottomOf(activeLine)))
      .toBeGreaterThanOrEqual(-1);
  },
);
