// SPDX-License-Identifier: MPL-2.0

import { rspack } from "@rspack/core";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

import { COMPRESSED } from "./server.js";

const root = path.join(import.meta.dirname, "..");
const app = path.join(import.meta.dirname, "app");
const dist = path.join(import.meta.dirname, "dist");
const web = path.join(root, "web/.webpack");

// The web build without what a recording viewer never loads
const LEFT_OUT =
  /^(docs|sw.*\.js|workbox-.*|link-preview\.jpg|install-.*\.jpg|(shortcut|maskable)-.*\.png|robots\.txt|sitemap\.xml)$|\.map$/;

await rm(app, { recursive: true, force: true });
await rm(dist, { recursive: true, force: true });
await cp(web, app, {
  recursive: true,
  filter: (file) => !LEFT_OUT.test(path.relative(web, file)),
});

// Before the app's own script, so that no key is missed while it loads. Inside the page, so that the
// browser draws it without waiting for them.
const added = await Promise.all(
  ["keys.js", "links.js", "loginHost.js"].map(
    async (name) => await readFile(path.join(import.meta.dirname, name), "utf8"),
  ),
);
const indexFile = path.join(app, "index.html");
const index = await readFile(indexFile, "utf8");
if (!index.includes("<head>")) {
  throw new Error("The web build's index.html has no <head>");
}
await writeFile(
  indexFile,
  index.replace("<head>", () => `<head><script>${added.join("</script><script>")}</script>`),
);

// Less than half the size once installed, and server.js sends the files as they are
const compress = promisify(brotliCompress);
await Promise.all(
  (await readdir(app, { recursive: true }))
    .filter((name) => COMPRESSED.has(path.extname(name)))
    .map(async (name) => {
      const file = path.join(app, name);
      const params = { [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS };
      await writeFile(`${file}.br`, await compress(await readFile(file), { params }));
      await rm(file);
    }),
);

// The part that reads recordings, from the app's own MCAP code
const compiler = rspack({
  mode: "production",
  target: "node22",
  entry: path.join(import.meta.dirname, "messages.ts"),
  output: { path: dist, filename: "messages.js", library: { type: "commonjs2" } },
  resolve: {
    extensions: [".ts", ".js"],
    alias: {
      "@digitalis/mcap-core": path.join(root, "packages/mcap-core/src"),
    },
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        loader: "builtin:swc-loader",
        options: { jsc: { parser: { syntax: "typescript" }, target: "es2022" } },
      },
    ],
  },
});
const stats = await new Promise((resolve, reject) => {
  compiler.run((error, result) => {
    if (error) {
      reject(error);
    } else {
      resolve(result);
    }
  });
});
if (stats.hasErrors()) {
  throw new Error(stats.toString("errors-only"));
}

// Not bundled: it loads its .wasm file from its own folder
const { resolve } = createRequire(path.join(root, "packages/mcap-support/package.json"));
await cp(path.dirname(resolve("@foxglove/wasm-lz4")), path.join(dist, "lz4"), { recursive: true });
