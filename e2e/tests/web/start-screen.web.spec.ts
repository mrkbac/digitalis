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
  // WebKit keeps `document.fonts.ready` waiting until the held app has loaded
  await page.waitForFunction(() => document.fonts.status === "loaded");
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

/** Keeps the app from loading until the returned function is called. */
async function holdApp(page: Page): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/startup-app/, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

/** Without showOpenFilePicker the app uses a file input, whose picker Playwright can see. */
async function useFileInput(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "showOpenFilePicker");
  });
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
    const release = await holdApp(page);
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

test("runs the last click made before the app has loaded @smoke", async ({ page }) => {
  const release = await holdApp(page);
  await page.goto("/", { waitUntil: "commit" });
  const startScreen = page.locator("#start-screen");
  await expect(startScreen.getByText("Loading…")).toBeVisible();
  await startScreen.getByText("Explore sample data").click();
  await startScreen.getByText("Live", { exact: true }).click();
  await expect(startScreen.locator(".clicked")).toHaveText("Live");

  release();
  await expect(page.getByRole("button", { name: "Live", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("opens the file picker for a click made before the app has loaded @smoke", async ({
  page,
}) => {
  await useFileInput(page);
  const release = await holdApp(page);
  await page.goto("/", { waitUntil: "commit" });
  await page.locator("#start-screen .card", { hasText: "Open local file(s)..." }).click();

  const picker = page.waitForEvent("filechooser");
  release();
  await picker;
});

test("asks for a new click when the browser no longer allows the file picker @smoke", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false } });
  });
  await useFileInput(page);
  const release = await holdApp(page);
  await page.goto("/", { waitUntil: "commit" });
  await page.locator("#start-screen .card", { hasText: "Open local file(s)..." }).click();
  release();

  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose file" }).click();
  await picker;
});

/** The boxes that the empty workspace of the start screen and the app's own both have. */
async function boxes(page: Page, selectors: string[]) {
  return await Promise.all(
    selectors.map(async (selector) => {
      const { x, y, width, height } = (await page.locator(selector).boundingBox())!;
      return [x, y, width, height].map(Math.round);
    }),
  );
}

test("shows the empty workspace in the same place when a link opens a recording @smoke", async ({
  page,
}) => {
  // Never answers, so that the app keeps opening it
  await page.route("https://example.com/**", async () => {});
  const release = await holdApp(page);
  await page.goto("/?ds=remote-file&ds.url=https://example.com/a.mcap", { waitUntil: "commit" });
  await expect(page.locator("#start-screen header")).toBeVisible();
  await expect(page.locator("#start-screen main")).toBeHidden();
  const before = await boxes(page, [
    "#start-screen .logo",
    "#start-screen .left",
    "#start-screen .playback",
  ]);

  // No start page will come to run it
  await page.locator("#start-screen .command").click();
  await expect(page.locator("#start-screen .clicked")).toHaveCount(0);

  release();
  await expect(page.locator("#start-screen")).toHaveCount(0);
  const [logo, sidebar, playback] = await boxes(page, [
    "[data-testid=AppMenuButton] svg >> nth=0",
    "div:has(> [data-testid=sidebar-left])",
    "[data-testid=playback-controls] > div >> nth=-1",
  ]);
  expect(before[0]?.slice(0, 2)).toEqual(logo.slice(0, 2));
  expect(before.slice(1)).toEqual([sidebar, playback]);

  // It was part of the picture, so it only moves when the user closes it. That is read at once:
  // on a slow computer the sidebar can be gone before the next frame.
  const moving = await page.getByTestId("sidebar-left").evaluate(async (element) => {
    const panel = element.parentElement!;
    const animated = () => [panel, element].map((node) => node.getAnimations().length);
    const open = animated();
    const closing = new Promise<number[]>((resolve) => {
      new MutationObserver(() => {
        resolve(animated());
      }).observe(panel, { attributeFilter: ["class"] });
    });
    document.querySelector<HTMLElement>("[data-testid=sidebar-close-left]")!.click();
    return { open, closing: await closing };
  });
  expect(moving).toEqual({ open: [0, 0], closing: [1, 0] });
});

test("starts without the left sidebar if it was closed @smoke", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "fox.workspace",
      JSON.stringify({ state: { sidebars: { left: { open: false } } }, version: 1 }),
    );
  });
  await holdApp(page);
  await page.goto("/?ds=remote-file&ds.url=https://example.com/a.mcap", { waitUntil: "commit" });
  await expect(page.locator("#start-screen .playback")).toBeVisible();
  expect((await page.locator("#start-screen .left").boundingBox())?.width).toBe(0);
});
