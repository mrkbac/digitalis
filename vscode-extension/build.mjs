// SPDX-License-Identifier: MPL-2.0

import { cp, rm } from "node:fs/promises";
import path from "node:path";

const source = path.join(import.meta.dirname, "../web/.webpack");
const target = path.join(import.meta.dirname, "app");

// The web build without what a recording viewer never loads
const LEFT_OUT = /^(docs|tailscale|sw.*\.js|workbox-.*)$|\.map$/;

await rm(target, { recursive: true, force: true });
await cp(source, target, {
  recursive: true,
  filter: (file) => !LEFT_OUT.test(path.relative(source, file)),
});
