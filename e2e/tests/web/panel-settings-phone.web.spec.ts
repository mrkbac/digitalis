// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Page, test } from "@playwright/test";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

// Table is in a tab that isn't the active one, which a phone shows all the same
const LAYOUT = {
  configById: {
    "RosOut!a": {},
    "Notes!b": {},
    "Table!c": {},
    "Tab!t": {
      activeTabIdx: 0,
      tabs: [
        { title: "One", layout: { panels: ["Notes!b"] } },
        { title: "Two", layout: { panels: ["Table!c"] } },
      ],
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: {
    direction: "row",
    children: [{ panels: ["RosOut!a"] }, { panels: ["Tab!t"] }],
  },
};

const panelTab = (page: Page, name: string) =>
  page.getByRole("tablist", { name: "Panels" }).getByRole("tab", { name, exact: true });

async function expectSettingsOf(page: Page, name: string) {
  const sidebar = page.getByTestId("sidebar-left");
  await page.getByTestId("left-sidebar-button").tap();
  await sidebar.getByRole("tab", { name: "Panel", exact: true }).tap();
  await expect(sidebar.getByText(`${name} panel`, { exact: true })).toBeVisible();
  await page.goBack();
  await expect(sidebar).toBeHidden();
  await expect(panelTab(page, name)).toHaveAttribute("aria-selected", "true");
}

test("on a phone, the sidebar shows the settings of the panel in view", {
  tag: "@regression",
}, async ({ page }) => {
  // Given a layout with several panels
  await page.route("**/phone-layout.json", async (route) => {
    await route.fulfill({ json: LAYOUT });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/phone-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await expect(panelTab(page, "Log")).toHaveAttribute("aria-selected", "true");
  await expectSettingsOf(page, "Log");

  // When another panel is picked in the bottom bar, Then its settings show, also the second time
  await panelTab(page, "Notes").tap();
  await expectSettingsOf(page, "Notes");
  await expectSettingsOf(page, "Notes");

  // And so for a panel in a tab that isn't active, picked in the overview
  await page.getByRole("button", { name: "All panels" }).tap();
  await page.getByRole("button", { name: "Table", exact: true }).tap();
  await expectSettingsOf(page, "Table");
  await expectSettingsOf(page, "Table");

  // When the app reloads, Then the panel in view and its settings are still the same
  await page.goto("/");
  await page.getByTestId("open-empty-workspace").tap();
  await expect(panelTab(page, "Table")).toHaveAttribute("aria-selected", "true");
  await expectSettingsOf(page, "Table");
});
