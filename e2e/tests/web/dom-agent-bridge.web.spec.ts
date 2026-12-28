// SPDX-License-Identifier: MPL-2.0

import { expect, Page, test } from "@playwright/test";

import { loadFiles } from "../../fixtures/load-files";

/** Sends one request the way a browser agent that can only click and type would, and reads the answer. */
async function send(page: Page, request: Record<string, unknown>) {
  await page.locator("#digitalis-agent-request").fill(JSON.stringify(request));
  await page.getByRole("button", { name: "Execute agent request" }).click();
  const response = page.getByLabel("Agent response");
  await expect(response).toHaveAttribute("data-request-id", String(request.id));
  await expect(response).toHaveAttribute("data-status", /^(done|error)$/);
  return JSON.parse((await response.textContent()) ?? "") as {
    id: string;
    status: string;
    results: { index: number; ok: boolean; data?: unknown; error?: { code: string } }[];
  };
}

test("drives the agent tools through the DOM alone", { tag: "@regression" }, async ({ page }) => {
  await page.goto("/");
  await loadFiles({ mainWindow: page, filenames: "example.mcap" });
  // The play button is there before the recording's data is
  await expect(page.getByTestId("PlaybackTime-elapsed")).toHaveText(/ \/ 0:00:03$/);

  // Nothing shows until an agent opens it
  await expect(page.locator("#digitalis-agent-request")).toHaveCount(0);
  // Under the app until focused, so a stray click in the corner can't open it
  const viewport = page.viewportSize()!;
  await page.mouse.click(1, viewport.height - 2);
  await expect(page.locator("#digitalis-agent-request")).toHaveCount(0);
  const open = page.getByRole("button", { name: "Open Digitalis Agent Tools" });
  await open.focus();
  await open.click();

  const list = await send(page, { id: "list", method: "list" });
  expect(list.status).toBe("done");
  const names = (list.results[0].data as { name: string }[]).map(({ name }) => name);
  expect(names).toContain("get_overview");

  const overview = await send(page, { id: "overview", method: "call", name: "get_overview" });
  expect(overview.results[0]).toMatchObject({
    ok: true,
    data: expect.stringContaining("example.mcap"),
  });

  const batch = await send(page, {
    id: "batch",
    method: "batch",
    commands: [
      { name: "seek", input: { time_s: 0 } },
      { name: "no_such_tool" },
      { name: "get_overview" },
    ],
  });
  expect(batch.status).toBe("error");
  expect(batch.results.map(({ ok }) => ok)).toEqual([true, false, true]);
  expect(batch.results[1].error?.code).toBe("unknown_tool");
});
