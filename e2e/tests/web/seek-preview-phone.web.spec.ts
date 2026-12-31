// SPDX-License-Identifier: MPL-2.0

import { type CDPSession, devices, expect, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

async function touch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
  point?: { x: number; y: number },
) {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [point] : [] });
}

test(
  "on a phone, the seek preview shows only while a finger is on the seek bar",
  { tag: "@regression" },
  async ({ page }) => {
    // Given a recording whose seek bar was tapped, after which the browser sends mouse events
    await page.goto("/");
    await loadFiles({ mainWindow: page, filenames: "custom-camera-model.mcap" });
    const bar = page.getByTestId("playback-slider");
    const preview = page.getByText("Elapsed", { exact: true });
    await expect(bar).toBeVisible();
    await bar.tap();
    await expect(preview).toBeHidden();

    const box = (await bar.boundingBox())!;
    const y = box.y + box.height / 2;
    const at = (fraction: number) => ({ x: box.x + box.width * fraction, y });
    const cdp = await page.context().newCDPSession(page);

    const ends = [
      { type: "touchEnd", last: at(0.6) },
      // Lifted above the bar
      { type: "touchEnd", last: { ...at(0.7), y: y - 200 } },
      // Taken over by the system
      { type: "touchCancel", last: at(0.4) },
    ] as const;
    for (const { type, last } of ends) {
      // When a finger drags along the seek bar, Then the preview shows
      await touch(cdp, "touchStart", at(0.2));
      await touch(cdp, "touchMove", at(0.3));
      await touch(cdp, "touchMove", last);
      await expect(preview).toBeVisible();

      // When the finger is gone, Then so is the preview
      await touch(cdp, type);
      await expect(preview).toBeHidden();
    }
  },
);
