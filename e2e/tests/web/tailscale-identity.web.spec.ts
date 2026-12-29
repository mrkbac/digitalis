// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";

// WebKit can't store a key from the shared worker that runs Tailscale, so a page does it there
test(
  "the browser can store the key of the Tailscale identity",
  {
    tag: "@regression",
  },
  async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("user-button").click();
    await expect(page.getByRole("menu").getByText("Tailscale", { exact: true })).toBeVisible();
    await expect
      .poll(
        async () =>
          await page.evaluate(async () => {
            const databases = await indexedDB.databases();
            if (!databases.some(({ name }) => name === "lichtblick-tailscale")) {
              return 0; // opening it would create it without its stores
            }
            const result = async <T>(request: IDBRequest<T>) =>
              await new Promise<T>((resolve, reject) => {
                request.onsuccess = () => {
                  resolve(request.result);
                };
                request.onerror = () => {
                  reject(request.error!);
                };
              });
            const db = await result(indexedDB.open("lichtblick-tailscale"));
            const count = await result(db.transaction("keys").objectStore("keys").count());
            db.close();
            return count;
          }),
      )
      .toBe(1);
  },
);
