// SPDX-License-Identifier: MPL-2.0

import { devices, expect, test } from "@playwright/test";

import { McapWriter, TempBuffer } from "@digitalis/mcap-core";

const { defaultBrowserType: _browser, ...phone } = devices["Pixel 7"];
test.use(phone);

const NAME = "live-2026-11-07T10-30-00-000-ab12@robot.local_8765.mcap";
const START = BigInt(Date.UTC(2026, 10, 7, 10, 30)) * 1_000_000n;

/** What a killed app leaves behind: 90 s of messages, a second each, without a summary. */
async function createCutOffRecording(): Promise<Buffer> {
  const buffer = new TempBuffer();
  const writer = new McapWriter({ writable: buffer, chunkSize: 1 });
  await writer.start({ profile: "", library: "" });
  const schemaId = await writer.registerSchema({
    name: "test",
    encoding: "jsonschema",
    data: new TextEncoder().encode('{"type":"object"}'),
  });
  const channelId = await writer.registerChannel({
    topic: "/status",
    schemaId,
    messageEncoding: "json",
    metadata: new Map(),
  });
  for (let i = 0; i <= 90; i++) {
    const time = START + BigInt(i) * 1_000_000_000n;
    await writer.addMessage({
      channelId,
      sequence: i,
      logTime: time,
      publishTime: time,
      data: new TextEncoder().encode("{}"),
    });
  }
  return Buffer.from(buffer.get());
}

test(
  "finishes a live recording the app was closed on",
  { tag: "@regression" },
  async ({ page }) => {
    // GIVEN
    await page.goto("/");
    const cutOff = await createCutOffRecording();
    await page.evaluate(
      async ({ name, bytes }) => {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle("live-recordings", { create: true });
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write(new Uint8Array(bytes));
        await writable.close();
      },
      { name: NAME, bytes: [...cutOff] },
    );

    // WHEN
    await page.getByRole("button", { name: "Live recordings", exact: true }).click();

    // THEN
    const row = page.getByRole("button", { name: /robot · 1:30/ }).last();
    await expect(row).toBeVisible();
    // The list has most of a phone's screen
    expect((await row.boundingBox())!.y).toBeLessThan(260);
    await expect(page.getByText("No summary")).toBeHidden();
    // Finished on disk, behind the unchanged messages
    const stored = await page.evaluate(async (name) => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle("live-recordings");
      return [
        ...new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer()),
      ];
    }, NAME);
    expect(Buffer.from(stored.slice(0, cutOff.length)).equals(cutOff)).toBe(true);
    expect(stored.slice(-8)).toEqual([0x89, 0x4d, 0x43, 0x41, 0x50, 0x30, 0x0d, 0x0a]);
  },
);
