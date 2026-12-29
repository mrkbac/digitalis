// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const row = (...ids: string[]) => ({
  direction: "row",
  children: ids.map((id) => ({ panels: [id] })),
});

// Three tiles fit in a row: the first row is the root layout, the second a tab
const LAYOUT = {
  configById: {
    "Tab!t": {
      activeTabIdx: 0,
      tabs: [{ title: "One", layout: row("RawMessages!d", "Plot!e", "Gauge!f") }],
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: row("RosOut!a", "Notes!b", "Table!c", "Tab!t"),
};

test(
  "on a phone, a panel can be dragged to another row of the overview, into a tab",
  {
    tag: "@regression",
  },
  async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Real touches need Chrome's debugging protocol");
    // Given the overview of a layout with a Tab panel
    await page.route("**/phone-layout.json", async (route) => {
      await route.fulfill({ json: LAYOUT });
    });
    const layoutUrl = encodeURIComponent("http://localhost:8080/phone-layout.json");
    await page.goto(`/?layoutUrl=${layoutUrl}`);
    await page.getByRole("button", { name: "All panels" }).tap();
    const tiles = page.locator("[data-tile-id]");
    const order = async () =>
      await tiles.evaluateAll((all) => all.map((tile) => tile.getAttribute("data-tile-id")));
    await expect(tiles).toHaveCount(6);

    // When the first tile is held and dragged onto the one below
    const cdp = await page.context().newCDPSession(page);
    const touch = async (type: "touchStart" | "touchMove", x: number, y: number) => {
      await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x, y }] });
    };
    const center = async (index: number) => {
      const tile = tiles.nth(index);
      await tile.click({ trial: true }); // in place, the drawer has slid in
      const box = (await tile.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const from = await center(0);
    const to = await center(3);
    expect(to.y).toBeGreaterThan(from.y + 20);
    await touch("touchStart", from.x, from.y);
    await expect(tiles.nth(0)).toHaveClass(/tileLifted/);
    for (let step = 1; step <= 5; step++) {
      await touch("touchMove", from.x, from.y + ((to.y - from.y) * step) / 5);
    }

    // Then the others make room, and it stays there after the drop
    const moved = ["Notes!b", "Table!c", "RawMessages!d", "RosOut!a", "Plot!e", "Gauge!f"];
    await expect.poll(order).toEqual(moved);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator('[class*="tileLifted"]')).toHaveCount(0);
    expect(await order()).toEqual(moved);
  },
);
