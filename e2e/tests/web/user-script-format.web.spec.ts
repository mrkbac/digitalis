// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";

const UNFORMATTED = `import { Input,   Message } from "./types";
export const inputs = ["/imu"];
export const output = "/studio_script/x";
type Event = Input<"/imu">;
type Result = Message<"std_msgs/Bool">|undefined;
export default function script(event: Event): Result {
        if(event.topic==="/imu"){
\t\treturn {data:true};
        }
}`;

const FORMATTED = `import { Input, Message } from "./types";
export const inputs = ["/imu"];
export const output = "/studio_script/x";
type Event = Input<"/imu">;
type Result = Message<"std_msgs/Bool"> | undefined;
export default function script(event: Event): Result {
  if (event.topic === "/imu") {
    return { data: true };
  }
}`;

test("formats every opened user script when it is saved", { tag: "@smoke" }, async ({ page }) => {
  // Given two scripts with untidy spacing, one of them open
  const layout = {
    configById: { "NodePlayground!a": { selectedNodeId: "one", autoFormatOnSave: true } },
    globalVariables: {},
    userNodes: {
      one: { name: "first-script", sourceCode: UNFORMATTED },
      two: { name: "second-script", sourceCode: UNFORMATTED },
    },
    playbackConfig: { speed: 1 },
    layout: "NodePlayground!a",
  };
  await page.route("**/user-script-layout.json", async (route) => {
    await route.fulfill({ json: layout });
  });
  const layoutUrl = encodeURIComponent("http://localhost:8080/user-script-layout.json");
  await page.goto(`/?layoutUrl=${layoutUrl}`);
  await loadFiles({ mainWindow: page, filenames: "example.mcap" });
  await page.getByRole("button", { name: "Run scripts" }).click();

  const code = page.locator(".cm-content");
  const shownCode = async () => (await code.locator(".cm-line").allTextContents()).join("\n");
  const formatBySaving = async () => {
    await code.click();
    // Saving again is harmless, and TypeScript may still be loading at the first try
    await expect(async () => {
      await page.keyboard.press("ControlOrMeta+s");
      expect(await shownCode()).toBe(FORMATTED);
    }).toPass();
  };

  // When it is saved, then TypeScript tidies it
  await formatBySaving();

  // And the script opened after it gets the same indentation
  await page.getByTestId("script-menu-button").click();
  await page.getByRole("menuitem", { name: "second-script" }).click();
  await expect.poll(shownCode).not.toBe(FORMATTED);
  await formatBySaving();
});
