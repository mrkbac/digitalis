// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

import { loadFiles } from "../../../fixtures/load-files";
import { PlayerControls } from "../../../page-objects";

test.setTimeout(45_000);

/** One contribution of each kind that a recording can show, all read by one panel */
const EXTENSION = `module.exports.activate = (ctx) => {
  ctx.registerMessageConverter({
    fromSchemaName: "MouseEvent",
    toSchemaName: "e2e.Doubled",
    converter: ({ clientX }) => ({ doubled: clientX * 2 }),
  });
  ctx.registerMessageConverter({
    type: "topic",
    inputTopics: ["mouse"],
    outputTopic: "/counted",
    outputSchemaName: "e2e.Counted",
    create: () => {
      let count = 0;
      return () => ({ count: ++count });
    },
  });
  ctx.registerTopicAliases(() => [{ sourceTopicName: "mouse", name: "/pointer" }]);
  ctx.registerPanel({
    name: "Sandbox check",
    initPanel: (context) => {
      const seen = { converter: false, topicConverter: false, alias: false };
      const show = () => {
        let appStorage = "blocked";
        try {
          appStorage = parent.localStorage.length + " entries";
        } catch {}
        context.panelElement.textContent = JSON.stringify({ ...seen, appStorage });
      };
      show();
      context.onRender = ({ currentFrame }, done) => {
        for (const { topic, schemaName, message } of currentFrame ?? []) {
          if (schemaName === "e2e.Doubled") seen.converter = message.doubled % 2 === 0;
          if (topic === "/counted") seen.topicConverter = message.count > 0;
          if (topic === "/pointer") seen.alias = typeof message.clientX === "number";
        }
        show();
        done();
      };
      context.watch("currentFrame");
      context.subscribe([
        { topic: "mouse", convertTo: "e2e.Doubled" },
        { topic: "/counted" },
        { topic: "/pointer" },
      ]);
      return () => {
        context.panelElement.ownerDocument.defaultView.localStorage.setItem("closed", "yes");
      };
    },
  });
};`;

/**
 * GIVEN an installed extension with a panel, converters and a topic alias
 * WHEN its panel shows a recording
 * THEN all of them work, and the extension can't read the app's storage
 * AND the panel's own cleanup runs when it is removed
 */
test("runs an extension's contributions in its sandbox", { tag: "@smoke" }, async ({ page }) => {
  // Given
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      return await root.getDirectoryHandle("sandbox-extension", { create: true });
    };
  });
  await page.goto("/");
  await page.evaluate(async (source) => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("sandbox-extension", { create: true });
    const dist = await directory.getDirectoryHandle("dist", { create: true });
    const write = async (parent: FileSystemDirectoryHandle, name: string, content: string) => {
      const file = await (await parent.getFileHandle(name, { create: true })).createWritable();
      await file.write(content);
      await file.close();
    };
    const info = { name: "sandbox-check", publisher: "e2e", version: "1.0.0" };
    await write(directory, "package.json", JSON.stringify({ ...info, displayName: "Sandbox" }));
    await write(dist, "extension.js", source);
  }, EXTENSION);
  await page.keyboard.press("Escape");
  await page.getByTestId("AppMenuButton").click();
  await page.getByRole("menuitem", { name: "Extensions…", exact: true }).click();
  await page.getByRole("button", { name: "Load extension folder" }).click();
  await expect(
    page.getByTestId("extension-list-entry").getByText("Sandbox", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // When
  await loadFiles({ mainWindow: page, filenames: "example-2.mcap" });
  const player = new PlayerControls(page);
  await expect(player.getPlayButton()).toBeEnabled();
  await page.getByTestId("AddPanelButton").click();
  await page.getByTestId("panel-menu-item Sandbox check").click();
  await page.keyboard.press("Escape");
  await player.getPlayButton().click();

  // Then
  const frame = page.locator('iframe[sandbox*="allow-scripts"]:visible').contentFrame();
  await expect(frame.locator("#panel")).toHaveText(
    '{"converter":true,"topicConverter":true,"alias":true,"appStorage":"blocked"}',
    { timeout: 15_000 },
  );

  // When
  const panel = page
    .getByTestId(/^panel-mouseenter-container/)
    .filter({ has: page.locator('iframe[sandbox*="allow-scripts"]') });
  await panel.getByTestId("panel-menu").click();
  await page.getByTestId("panel-menu-remove").click();

  // Then
  await expect(page.locator('iframe[sandbox*="allow-scripts"]:visible')).toHaveCount(0);
  await expect
    .poll(async () => await page.evaluate(() => Object.values(localStorage).join()))
    .toContain("closed");
});
