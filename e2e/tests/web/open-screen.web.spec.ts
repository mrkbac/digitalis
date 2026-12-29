// SPDX-License-Identifier: MPL-2.0

import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { loadFiles } from "../../fixtures/load-files";

test(
  "the Open screen is its own step, and closing a source returns to it",
  {
    tag: "@smoke",
  },
  async ({ page }) => {
    // Given a fresh start: the Open screen, with no panels behind it
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    await expect(openScreen).toBeVisible();
    await expect(page.getByTestId("workspace-panels")).toHaveCount(0);
    await expect(page.getByTestId("AddPanelButton")).toHaveCount(0);

    // When Escape is pressed, Then the Open screen stays (the empty workspace is entered on purpose)
    await page.keyboard.press("Escape");
    await expect(openScreen).toBeVisible();

    // When the empty workspace is opened, Then the layout is there to edit
    await page.getByTestId("open-empty-workspace").click();
    await expect(openScreen).toBeHidden();
    await expect(page.getByTestId("panel-menu").first()).toBeVisible();
    await expect(page.getByTestId("AddPanelButton")).toBeVisible();

    // When a file is opened and then closed, Then the app returns to the Open screen
    await page.getByRole("button", { name: "Open data…" }).first().click();
    await expect(openScreen).toBeVisible();
    await loadFiles({ mainWindow: page, filenames: "example.mcap" });
    await expect(openScreen).toBeHidden();
    await page.getByRole("button", { name: "Close data source" }).click();
    await expect(openScreen).toBeVisible();
    await expect(page.getByTestId("workspace-panels")).toHaveCount(0);
  },
);

test(
  "a link that opens a source skips the Open screen",
  { tag: "@regression" },
  async ({ page, baseURL }) => {
    const data = await readFile(path.resolve("e2e/fixtures/assets/protocol-example.mcap"));
    await page.route("**/link-example.mcap", async (route) => {
      await route.fulfill({ body: data, contentType: "application/octet-stream" });
    });
    // Records whether the Open screen ever showed, even for a frame.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="DataSourceDialog"]')) {
          (window as { openScreenShown?: boolean }).openScreenShown = true;
        }
      }).observe(document, { childList: true, subtree: true });
    });

    await page.goto(
      `/?ds=remote-file&ds.url=${encodeURIComponent(new URL("/link-example.mcap", baseURL).href)}`,
    );

    await expect(page.getByRole("button", { name: "Close data source" })).toBeVisible();
    expect(
      await page.evaluate(() => (window as { openScreenShown?: boolean }).openScreenShown),
    ).toBeUndefined();
  },
);

test(
  "on a phone, Back from the workspace returns to the Open screen",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    await page.getByTestId("open-empty-workspace").click();
    await expect(openScreen).toBeHidden();

    await page.goBack();

    await expect(openScreen).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
  },
);

test(
  "on a phone, Back closes the source after playback rewrote the URL",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    await loadFiles({ mainWindow: page, filenames: "example.mcap" });
    await expect(openScreen).toBeHidden();
    // Playback keeps the URL's time current with replaceState
    await page.keyboard.press("Space");
    await expect.poll(() => new URL(page.url()).searchParams.has("time")).toBe(true);

    await page.goBack();

    await expect(openScreen).toBeVisible();
    await expect(page.getByRole("button", { name: "Close data source" })).toHaveCount(0);
    await expect(page.getByTestId("workspace-panels")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has("time")).toBe(false);
  },
);

test(
  "on a phone, Back closes a source opened from a link, and a reload keeps it closed",
  {
    tag: "@regression",
  },
  async ({ page, baseURL }) => {
    const data = await readFile(path.resolve("e2e/fixtures/assets/protocol-example.mcap"));
    await page.route("**/link-example.mcap", async (route) => {
      await route.fulfill({ body: data, contentType: "application/octet-stream" });
    });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(
      `/?ds=remote-file&ds.url=${encodeURIComponent(new URL("/link-example.mcap", baseURL).href)}`,
    );
    const closeButton = page.getByRole("button", { name: "Close data source" });
    const openScreen = page.getByTestId("DataSourceDialog");
    await expect(closeButton).toBeVisible();
    // A menu on top closes first and leaves the source open
    await page.getByRole("button", { name: "Data source actions" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(closeButton).toBeVisible();

    await page.goBack();

    await expect(openScreen).toBeVisible();
    await expect(closeButton).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has("ds")).toBe(false);
    await page.reload();
    await expect(openScreen).toBeVisible();
    await expect(closeButton).toHaveCount(0);
  },
);

test(
  "on a phone, Back closes a sidebar shown with the workspace before leaving it",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    await page.getByTestId("open-empty-workspace").click();
    await page.getByTestId("left-sidebar-button").click();
    await expect(page.getByTestId("sidebar-left")).toBeVisible();
    // The sidebar comes back together with the workspace when the Open screen closes
    await page.getByRole("button", { name: "Menu", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Open…" }).click();
    await expect(openScreen).toBeVisible();
    await page.getByTestId("open-empty-workspace").click();
    await expect(page.getByTestId("sidebar-left")).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId("sidebar-left")).toBeHidden();
    await expect(openScreen).toBeHidden();

    await page.goBack();
    await expect(openScreen).toBeVisible();
  },
);

test(
  "a phone's search box keeps its size while Open shows up in it",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    // Given a phone-sized window
    await page.setViewportSize({ width: 390, height: 844 });

    // When the Open screen shows
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    const field = openScreen.locator(".ui-InputBase").first();
    const open = openScreen.getByRole("button", { name: "Open", exact: true });
    const box = (await field.boundingBox())!;

    // Then the box is wide enough to type in, without a button that can't open anything
    expect(box.width).toBeGreaterThan(280);
    await expect(open).toHaveCount(0);

    // And typing an address offers Open inside the box, which stays as it is
    await openScreen.getByRole("searchbox").fill("robot.local");
    await expect(open).toBeEnabled();
    expect(await field.boundingBox()).toEqual(box);
  },
);

test(
  "the bottom row of the Open screen fits on one line",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    // On the overview, cards offer the sample data and the guide
    await openScreen.getByRole("button", { name: "Catalog", exact: true }).click();
    await page.setViewportSize({ width: 640, height: 740 });
    const footer = openScreen.locator("footer");
    await expect(footer.getByRole("button")).toHaveCount(3);

    // Every button is there, on the same line
    const boxes = [];
    for (const name of ["Explore sample data", "Guide", "Open empty workspace"]) {
      boxes.push((await footer.getByRole("button", { name }).boundingBox())!);
    }
    expect(new Set(boxes.map((box) => box.y)).size).toBe(1);
    expect(boxes[2].x + boxes[2].width).toBeLessThanOrEqual(640);
  },
);

test(
  "on a phone, the agent opens over the Open screen and closes back to it",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    const sidebar = page.getByTestId("sidebar-right");
    const askAgent = openScreen.getByRole("button", { name: "Ask the agent" });

    // When the agent is asked, Then its sidebar can be used: clicks fail on a covered element
    await askAgent.click();
    await sidebar.getByRole("tab", { name: "Variables" }).click();
    await expect(sidebar.getByRole("button", { name: "Add variable" })).toBeVisible();

    // When it is closed, by its button or by Back, Then the Open screen is there again
    await page.getByTestId("sidebar-close-right").click();
    await expect(sidebar).toBeHidden();
    await askAgent.click();
    await expect(sidebar).toBeVisible();
    await page.goBack();
    await expect(sidebar).toBeHidden();
    await expect(openScreen).toBeVisible();

    // When Open… is chosen while the sidebar covers the Open screen, Then the sidebar makes way
    await askAgent.click();
    await expect(sidebar).toBeVisible();
    await page.getByRole("button", { name: "Menu", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Open…" }).click();
    await expect(sidebar).toBeHidden();
    await expect(openScreen).toBeVisible();
  },
);

test(
  "on a phone, opening the Open screen closes the right sidebar that would cover it",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    const openScreen = page.getByTestId("DataSourceDialog");
    await page.getByTestId("open-empty-workspace").click();
    await page.getByTestId("right-sidebar-button").click();
    await expect(page.getByTestId("sidebar-right")).toBeVisible();

    await page.getByRole("button", { name: "Menu", exact: true }).first().click();
    await page.getByRole("menuitem", { name: "Open…" }).click();

    await expect(page.getByTestId("sidebar-right")).toBeHidden();
    await openScreen.getByTestId("open-empty-workspace").click();
    await expect(openScreen).toBeHidden();
    // Back leads to the Open screen, not to the closed sidebar's entry
    await page.goBack();
    await expect(openScreen).toBeVisible();
  },
);
