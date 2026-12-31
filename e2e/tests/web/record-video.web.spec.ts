// SPDX-License-Identifier: MPL-2.0

import { type Page, expect, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";
import config from "./playwright.config";

const project = config.projects![0];
test.use({
  launchOptions: {
    ...project.use!.launchOptions,
    // Answers the browser's share prompt with this tab
    args: [...project.use!.launchOptions!.args!, "--auto-accept-this-tab-capture"],
  },
});

/** The recorded video's size, and whether its middle row has more than one color. */
async function videoInfo(page: Page) {
  const video = page.getByRole("dialog").locator("video");
  await expect
    .poll(async () => await video.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThanOrEqual(2);
  return await video.evaluate((el: HTMLVideoElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(el, 0, 0);
    const row = context.getImageData(0, Math.floor(el.videoHeight / 2), el.videoWidth, 1).data;
    const colors = new Set<number>();
    for (let i = 0; i < row.length; i += 4) {
      colors.add((row[i] << 16) | (row[i + 1] << 8) | row[i + 2]);
    }
    return { width: el.videoWidth, height: el.videoHeight, isDrawn: colors.size > 1 };
  });
}

test(
  "records the layout and a single panel as videos",
  { tag: "@regression" },
  async ({ page }) => {
    // Two recordings, encoded in software
    test.setTimeout(90_000);
    await page.goto("/");
    await loadFiles({ mainWindow: page, filenames: "three-panels-layout.json" });
    await loadFiles({ mainWindow: page, filenames: "example-2.mcap" });
    const button = page.getByTestId("record-video-button");
    await expect(button).toBeEnabled();
    // The button can be ready before the panels are
    await expect(page.getByTestId("workspace-panels").locator("[data-panel-id]")).toHaveCount(3);
    const layout = (await page.getByTestId("workspace-panels").boundingBox())!;
    const panelBoxes = async () =>
      await page
        .getByTestId("workspace-panels")
        .locator("[data-panel-id]")
        .evaluateAll((panels) => panels.map((panel) => panel.getBoundingClientRect().toJSON()));
    const boxes = await panelBoxes();
    const place = (await button.boundingBox())!;

    await button.click();
    await page.getByRole("button", { name: "Until I stop" }).click();
    await page.getByRole("button", { name: "Record", exact: true }).click();
    const stop = page.getByRole("button", { name: "Stop recording and keep the video" });
    // Playback starts once the capture and the encoder run, which can take a busy machine a while
    await expect(page.getByTestId("play-button")).toHaveAccessibleName("Pause", {
      timeout: 20_000,
    });
    // Stop takes the button's place.
    const stopPlace = (await stop.boundingBox())!;
    expect(stopPlace.x).toBeCloseTo(place.x, 0);
    expect(stopPlace.width).toBeCloseTo(place.width, 0);
    await page.waitForTimeout(3000);
    await stop.click();
    // Software encoding on a busy machine may not give a frame by then: record longer
    const recorded = page.getByRole("dialog").locator("video");
    const tooShort = page.getByText("The recording was too short");
    await expect(recorded.or(tooShort)).toBeVisible({ timeout: 15_000 });
    if (await tooShort.isVisible()) {
      await page.getByRole("button", { name: "Record", exact: true }).click();
      await stop.waitFor();
      await page.waitForTimeout(10_000);
      await stop.click();
    }

    const whole = await videoInfo(page);
    expect(whole.isDrawn).toBe(true);
    expect(whole.width / whole.height).toBeCloseTo(layout.width / layout.height, 1);
    await expect(page.getByTestId("play-button")).toHaveAttribute("title", "Play");

    await page.getByRole("button", { name: "Record again" }).click();
    await page.getByRole("button", { name: "9:16" }).click();
    await page.getByRole("button", { name: "5 s", exact: true }).click();
    await page.getByRole("button", { name: "Record", exact: true }).click();
    const download = page.getByRole("button", { name: "Download video" });
    await expect(download).toBeVisible({ timeout: 15_000 });
    expect(await videoInfo(page)).toEqual({ width: 720, height: 1280, isDrawn: true });
    // The panels are back in their places.
    await expect.poll(panelBoxes).toEqual(boxes);

    const downloaded = page.waitForEvent("download");
    await download.click();
    expect((await downloaded).suggestedFilename()).toMatch(/^clip-.*\.(mp4|webm)$/);
  },
);
