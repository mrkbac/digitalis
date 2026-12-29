// SPDX-License-Identifier: MPL-2.0

import { expect, type Page, test } from "@playwright/test";

/** Texts that both the start screen of index.html and the app's start page show. */
const TEXTS = [
  "Open a recording or connect",
  "Search or run a command",
  "Overview",
  "Live recordings",
  "Open local file(s)...",
  "Compare…",
  "Explore sample data",
  "Guide",
];

/** Where each text shown on the page is: left, top and width. */
async function textPositions(page: Page): Promise<Record<string, number[]>> {
  await page.evaluate(async () => await document.fonts.ready);
  return await page.evaluate((texts) => {
    const positions: Record<string, number[]> = {};
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent!.trim();
      const range = document.createRange();
      range.selectNodeContents(node);
      const { x, y, width } = range.getBoundingClientRect();
      const isHidden = node.parentElement!.closest(".ui-visuallyHidden") != undefined;
      if (texts.includes(text) && width > 0 && !isHidden) {
        positions[text] ??= [x, y, width].map(Math.round);
      }
    }
    return positions;
  }, TEXTS);
}

for (const viewport of [
  { width: 1350, height: 940 },
  { width: 800, height: 1100 },
  { width: 412, height: 823 },
]) {
  test(`shows the start page before the app has loaded, in the same place, ${viewport.width} px wide @smoke`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/startup-app/, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/", { waitUntil: "commit" });
    const startScreen = page.locator("#start-screen");
    await expect(startScreen).toBeVisible();
    const before = await textPositions(page);
    // A phone has neither the title nor the search in the app bar
    expect(Object.keys(before)).toHaveLength(TEXTS.length - (viewport.width < 600 ? 2 : 0));

    release();
    await expect(page.getByTestId("open-empty-workspace")).toBeVisible();
    await expect(startScreen).toHaveCount(0);
    expect(await textPositions(page)).toEqual(before);
  });
}

test("leaves out the start page when a link opens a recording @smoke", async ({ page }) => {
  await page.route(/startup-app/, async () => {});
  await page.goto("/?ds=remote-file&ds.url=https://example.com/a.mcap", { waitUntil: "commit" });
  await expect(page.locator("#start-screen header")).toBeVisible();
  await expect(page.locator("#start-screen main")).toBeHidden();
});
