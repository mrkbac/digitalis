// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs";
import path from "node:path";

const ASSETS = path.join(import.meta.dirname, "assets");

// The app waits for its fonts before it renders, so a full one (over 100 KB) must not slip in
it("keeps the fonts cut to the characters the app declares", () => {
  const files = fs.readdirSync(ASSETS).filter((file) => file.endsWith(".woff2"));
  expect(files).toHaveLength(6);
  for (const file of files) {
    expect(fs.statSync(path.join(ASSETS, file)).size).toBeLessThan(40_000);
  }
});
