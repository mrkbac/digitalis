// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

test(
  "on a phone, every guide page fits the window and keeps its buttons in reach",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    test.slow();
    await page.goto("/");
    await page
      .getByTestId("DataSourceDialog")
      .getByRole("button", { name: /^Guide/ })
      .tap();
    const guide = page.getByRole("dialog");
    const entries = guide.getByRole("navigation", { name: "Guide" }).locator(".ui-ListItemButton");
    await expect(entries.filter({ hasText: "Message paths" })).toBeVisible();
    const titles = await entries.allTextContents();
    expect(titles.length).toBeGreaterThan(30);

    const problems: string[] = [];
    for (const [index, title] of titles.entries()) {
      await entries.nth(index).tap();
      const main = guide.getByRole("main");
      const heading = main.getByRole("heading", { level: 2 });
      await expect(heading).toHaveText(title);
      const back = main.getByRole("button", { name: "Guide" });

      // The page scrolls down only, and its title is clear of the button above it
      const [scrollWidth, clientWidth] = await main.evaluate((el) => [
        el.scrollWidth,
        el.clientWidth,
      ]);
      if (scrollWidth > clientWidth) {
        problems.push(`${title}: ${scrollWidth - clientWidth} px too wide`);
      }
      const backBox = (await back.boundingBox())!;
      if (backBox.y + backBox.height > (await heading.boundingBox())!.y) {
        problems.push(`${title}: the back button covers the title`);
      }

      // Further down, the way back is still there, and most of the window shows the page
      const covered = await main.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        return Math.max(
          0,
          ...[...el.querySelectorAll("*")]
            .filter((child) => {
              // A demo clips its own sticky parts, so they scroll away with it
              let scroller = child.parentElement;
              while (scroller && getComputedStyle(scroller).overflowY === "visible") {
                scroller = scroller.parentElement;
              }
              return getComputedStyle(child).position === "sticky" && scroller === el;
            })
            .map((child) => child.getBoundingClientRect().bottom),
        );
      });
      if (covered > 100) {
        problems.push(`${title}: ${Math.round(covered)} px stay covered while scrolling`);
      }
      await expect(back)
        .toBeInViewport({ timeout: 1000 })
        .catch(() => {
          problems.push(`${title}: the back button scrolls away`);
        });
      await back.evaluate((el: HTMLElement) => {
        el.click();
      });
    }
    expect(problems).toEqual([]);
  },
);
