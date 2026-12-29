// SPDX-License-Identifier: MPL-2.0

import { devices, expect, type Page, test } from "@playwright/test";
import path from "node:path";

import { loadFiles } from "../../fixtures/load-files";
import { PlayerControls } from "../../page-objects";

// What our dialogs, menus and lists do only in a real browser; the rest is in ui/popups.test.tsx

async function openWithLayout(page: Page, configById: Record<string, unknown>): Promise<void> {
  await page.route("**/popups-layout.json", async (route) => {
    await route.fulfill({
      json: {
        configById,
        globalVariables: {},
        userNodes: {},
        playbackConfig: { speed: 1 },
        layout: { panels: Object.keys(configById) },
      },
    });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/popups-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await loadFiles({ mainWindow: page, filenames: "example-2.mcap" });
  await expect(new PlayerControls(page).getPlayButton()).toBeEnabled();
}

test(
  "a file dropped over an open recording always arrives",
  {
    tag: "@regression",
  },
  async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "only Chromium lets a test drag a file from outside");
    await openWithLayout(page, { "Notes!a": {} });
    await page.evaluate(() => {
      document.addEventListener(
        "drop",
        () => {
          document.body.dataset.drops = `${Number(document.body.dataset.drops ?? 0) + 1}`;
        },
        true,
      );
    });
    const devTools = await page.context().newCDPSession(page);
    const data = {
      items: [],
      files: [path.resolve("e2e/fixtures/assets/example.mcap")],
      dragOperationsMask: 1,
    };
    for (let round = 1; round <= 3; round++) {
      const drag = async (type: "dragEnter" | "dragOver" | "drop", x: number) => {
        await devTools.send("Input.dispatchDragEvent", { type, x, y: 400, data });
      };
      await drag("dragEnter", 600);
      for (let step = 0; step < 8; step++) {
        await drag("dragOver", 600 + step);
      }
      await expect(page.getByText("Drop a file here")).toBeVisible();
      await drag("dragOver", 620);
      await drag("drop", 620);
      await expect(page.locator("body")).toHaveAttribute("data-drops", `${round}`);
      await expect(page.getByText("Drop a file here")).toBeHidden();
    }
  },
);

test(
  "a click next to an open list closes only the list",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await openWithLayout(page, { "Notes!a": {} });
    await page.getByTestId("AppMenuButton").click();
    await page.getByRole("menuitem", { name: /^Settings/ }).click();
    const dialog = page
      .getByRole("dialog", { name: /settings/i })
      .or(page.locator("#app-settings-dialog"));
    const tab = dialog.getByRole("tab", { name: "Extensions" });
    const place = (await tab.boundingBox())!;
    await dialog.getByRole("combobox").last().click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.mouse.click(place.x + 10, place.y + 10);
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(tab).toHaveAttribute("aria-selected", "false");
  },
);

test(
  "the Compare dialog makes way while a recording is picked",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^Compare/ }).click();
    const title = page.getByRole("heading", { name: "Compare recordings" });
    await expect(title).toBeVisible();
    await page
      .getByRole("button", { name: /Pick a recording the way/ })
      .first()
      .click();
    await expect(title).toBeHidden();
  },
);

test("a context menu fades out where it was", { tag: "@regression" }, async ({ page }) => {
  await openWithLayout(page, { "Plot!a": { paths: [] } });
  await page.locator("canvas").first().click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const places = await menu.evaluate(async (element) => {
    const lefts = new Set([Math.round(element.getBoundingClientRect().left)]);
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    while (element.isConnected) {
      lefts.add(Math.round(element.getBoundingClientRect().left));
      await new Promise(requestAnimationFrame);
    }
    return [...lefts];
  });
  expect(places).toHaveLength(1);
});

/** Closes the open menu; the heights it has until it is gone. */
async function heightsWhileClosing(page: Page): Promise<number[]> {
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return await menu.evaluate(async (element: HTMLElement) => {
    const heights = new Set([element.offsetHeight]);
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    while (element.isConnected) {
      heights.add(element.offsetHeight);
      await new Promise(requestAnimationFrame);
    }
    return [...heights];
  });
}

test("the account menu closes in one piece", { tag: "@regression" }, async ({ page }) => {
  // Without its worker Tailscale fails right away, so that no news from it can change the items
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "SharedWorker");
  });
  await page.goto("/");
  await page.getByTestId("user-button").click();
  await expect(page.getByRole("menuitem", { name: "Retry Tailscale connection" })).toBeVisible();
  expect(await heightsWhileClosing(page)).toHaveLength(1);
});

test("the list of hidden tabs closes in one piece", { tag: "@regression" }, async ({ page }) => {
  const tabs = Array.from({ length: 30 }, (_, index) => ({ title: `Tab number ${index}` }));
  await openWithLayout(page, { "Tab!a": { activeTabIdx: 0, tabs } });
  await page.getByRole("button", { name: "Tabs that don't fit" }).click();
  expect(await heightsWhileClosing(page)).toHaveLength(1);
});

test(
  "a click next to a menu leaves the focus on its button",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await openWithLayout(page, { "Notes!a": {} });
    const button = page.getByTestId("panel-menu");
    await button.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.click(300, 700);
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(button).toBeFocused();
  },
);

test(
  "Tab leaves a field with an open list for the next one",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await openWithLayout(page, { "Publish!a": {} });
    const topic = page.getByRole("combobox", { name: "Topic", exact: true });
    await topic.click();
    await expect(topic).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(topic).toHaveAttribute("aria-expanded", "false");
    // Still in the settings, right after the field
    const isAfter = await topic.evaluate((field) => {
      const focused = document.activeElement!;
      const sidebar = field.closest('[data-testid="sidebar-left"]');
      return (
        sidebar?.contains(focused) === true &&
        (field.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      );
    });
    expect(isAfter).toBe(true);
  },
);

test.describe("on a phone", () => {
  const { defaultBrowserType: _browser, isMobile: _isMobile, ...phone } = devices["Pixel 7"];
  test.use(phone);

  test("a quick panel fills the screen", { tag: "@regression" }, async ({ page }) => {
    await openWithLayout(page, { "Notes!a": {} });
    await page.getByRole("button", { name: /^View data source info/ }).tap();
    const panel = page.getByRole("dialog", { name: "Data Source Info" });
    await expect(panel).toBeVisible();
    await expect
      .poll(async () => await panel.boundingBox())
      .toEqual({ x: 0, y: 0, ...page.viewportSize()! });
  });

  test("the guide's list takes the whole width", { tag: "@regression" }, async ({ page }) => {
    await page.goto("/");
    await page
      .getByTestId("DataSourceDialog")
      .getByRole("button", { name: /^Guide/ })
      .tap();
    const list = page.getByRole("dialog").getByRole("navigation", { name: "Guide" });
    await expect
      .poll(async () => (await list.boundingBox())?.width)
      .toBeGreaterThan(page.viewportSize()!.width - 40);
  });
});
