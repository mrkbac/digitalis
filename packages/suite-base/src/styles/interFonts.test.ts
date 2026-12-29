// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs";
import path from "node:path";

const ASSETS = path.join(import.meta.dirname, "assets");

// The app waits for all six fonts before it renders, so a full one (about 107 KB) must not slip in.
// To add characters, extend `unicode-range` in inter.css and cut the full fonts again. They are in
// the web folder of the Inter 3.19 release (the files here are already cut):
// uvx --from 'fonttools[woff]' pyftsubset Inter-Regular.woff2 --flavor=woff2 \
//   --layout-features=kern,calt,ccmp,locl,mark,mkmk,tnum,zero --output-file=<file> \
//   --unicodes=<the ranges, without spaces>
it("keeps the Inter fonts cut to the characters the app declares", () => {
  const files = fs.readdirSync(ASSETS).filter((file) => /^Inter-.*\.woff2$/.test(file));
  expect(files).toHaveLength(6);
  for (const file of files) {
    expect(fs.statSync(path.join(ASSETS, file)).size).toBeLessThan(22_000);
  }
});
