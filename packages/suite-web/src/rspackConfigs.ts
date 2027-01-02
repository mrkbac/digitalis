// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  type Compilation,
  type Configuration,
  type DevServer,
  type RspackPluginInstance,
  rspack,
} from "@rspack/core";
import { ReactRefreshRspackPlugin } from "@rspack/plugin-react-refresh";
import { readFile, stat, writeFile } from "fs/promises";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompressSync, constants, zstdCompress } from "node:zlib";
import path from "path";
import { generateSW } from "workbox-build";

import type { RspackArgv } from "@digitalis/suite-base/RspackArgv.ts";
import {
  isOverlayRuntimeError,
  makeConfig,
  ORGANIZATION_API_URL,
  type ProductInfo,
} from "@digitalis/suite-base/rspack.ts";
import * as palette from "@digitalis/theme/src/palette.ts";

import { ASSET_LIST_FILE, type AssetList, HASHED_FILE, RUNTIME_CACHE_NAME } from "./assetCache.ts";
import { startScreen } from "./startScreen.ts";
// Match the worker runtime to the versioned static WASM across web deployments.
const { version } = createRequire(import.meta.url)("@ai-ecoverse/wasm-tailscale/package.json") as {
  version: string;
};
const tailscaleWasm = fileURLToPath(import.meta.resolve("@ai-ecoverse/wasm-tailscale/main.wasm"));
const tailscaleAsset = `tailscale/client-${version}.wasm.zst`;

/**
 * Upper bound for the JS the web app loads before its first render: the entry chunk plus the
 * chunks index.tsx imports while starting (named "startup-*"). The build fails above it, so a
 * shared module that pulls in a panel's heavy dependencies (three.js, codemirror, a player) is caught
 * in CI instead of slowing every start. Raise it only for code that is needed to show the app.
 */
const STARTUP_JS_BUDGET_BYTES = 2_300_000;

/** The script that changes with every build: the version and the list of chunk files. */
const RUNTIME_CHUNK = "main-runtime";

/** See LazyPanelArea.tsx */
const PANEL_AREA_CHUNK = "panel-area";

/** Upper bound for what a new visitor downloads before the app shows: scripts, styles and fonts. */
const STARTUP_DOWNLOAD_BUDGET_BYTES = 1_000_000;

/**
 * Unhashed scripts in public/ that the service worker imports, in this order, before workbox's own
 * fetch listener: view-link-redirect.js redirects /<org>/view links before the app-shell fallback,
 * sw-worker-owners.js remembers which window created each worker, sw-offline-copy.js downloads the
 * lazy files of an update and reports the download's progress, sw-share-target.js stores files
 * shared to the app. packages/suite-web/.cloudflare/_headers keeps them uncached so new deploys reach them.
 */
const SW_IMPORT_SCRIPTS = [
  "view-link-redirect.js",
  "sw-worker-owners.js",
  "sw-offline-copy.js",
  "sw-share-target.js",
];

/**
 * Files (name to size) the app needs to start: the entry chunk group plus the "startup-*" groups
 * index.tsx imports, with their fonts and other assets. Source maps excluded.
 */
function startupAssets(compilation: Compilation): Map<string, number> {
  return chunkGroupAssets(compilation, (name) => name === "main" || name.startsWith("startup-"));
}

/** Files (name to size) that lay out panels, which a source needs but the start page doesn't. */
function panelAreaAssets(compilation: Compilation): Map<string, number> {
  return chunkGroupAssets(compilation, (name) => name === PANEL_AREA_CHUNK);
}

function chunkGroupAssets(
  compilation: Compilation,
  isIncluded: (chunkGroup: string) => boolean,
): Map<string, number> {
  const { namedChunkGroups = {} } = compilation.getStats().toJson({
    all: false,
    chunkGroups: true,
    assets: true,
  });
  for (const name of ["startup-app", "startup-webroot", PANEL_AREA_CHUNK]) {
    if (!namedChunkGroups[name]) {
      throw new Error(`The ${name} chunk group is missing, see index.tsx and LazyPanelArea.tsx`);
    }
  }
  const files = new Map<string, number>();
  for (const [name, group] of Object.entries(namedChunkGroups)) {
    if (isIncluded(name)) {
      for (const asset of [...(group.assets ?? []), ...(group.auxiliaryAssets ?? [])]) {
        if (!asset.name.endsWith(".map")) {
          files.set(asset.name, asset.size ?? 0);
        }
      }
    }
  }
  return files;
}

/** Fails the build when the startup files, compressed as the host does it, exceed the budget. */
async function checkStartupDownload(files: string[], outputPath: string) {
  const sizes = await Promise.all(
    files.map(async (file) => {
      const content = await readFile(path.join(outputPath, file));
      const packed = brotliCompressSync(content, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
      });
      return { file, size: Math.min(packed.length, content.length) };
    }),
  );
  const total = sizes.reduce((sum, { size }) => sum + size, 0);
  if (total > STARTUP_DOWNLOAD_BUDGET_BYTES) {
    const largest = sizes
      .sort((a, b) => b.size - a.size)
      .slice(0, 5)
      .map(({ file, size }) => `${file} ${Math.round(size / 1e3)} KB`);
    throw new Error(
      `The app downloads ${Math.round(total / 1e3)} KB to start, over the ${STARTUP_DOWNLOAD_BUDGET_BYTES / 1e3} KB budget. Largest: ${largest.join(", ")}`,
    );
  }
}

/**
 * Fails the build when the startup files exceed STARTUP_DOWNLOAD_BUDGET_BYTES or their scripts
 * STARTUP_JS_BUDGET_BYTES, and lists the scripts in startup-js.json for ci/perf-budget.ts.
 */
const startupBudgetPlugin: RspackPluginInstance = {
  apply: (compiler) => {
    compiler.hooks.afterEmit.tapPromise("StartupBudget", async (compilation) => {
      const assets = startupAssets(compilation);
      // startup waits for every font face (see waitForFonts.ts)
      const fonts = compilation
        .getAssets()
        .map(({ name }) => name)
        .filter((name) => name.endsWith(".woff2"));
      await checkStartupDownload(["index.html", ...assets.keys(), ...fonts], compiler.outputPath);
      const files = new Map([...assets].filter(([file]) => file.endsWith(".js")));
      await writeFile(
        path.join(compiler.outputPath, "startup-js.json"),
        JSON.stringify([...files.keys()]) ?? "",
      );
      const total = [...files.values()].reduce((sum, size) => sum + size, 0);
      if (total > STARTUP_JS_BUDGET_BYTES) {
        const largest = [...files]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([file, size]) => `${file} ${(size / 1e6).toFixed(2)} MB`);
        throw new Error(
          `Startup JS is ${(total / 1e6).toFixed(2)} MB, over the ${(STARTUP_JS_BUDGET_BYTES / 1e6).toFixed(2)} MB budget. Largest: ${largest.join(", ")}`,
        );
      }
    });
  },
};

/** In index.html, replaced by startupLinksPlugin */
const STARTUP_LINKS_PLACEHOLDER = "<!-- startup files -->";

/**
 * Tells the page about every startup file, so that they download at once. Otherwise the browser
 * learns of most of them only when the main script has arrived and run. Low priority: the page's
 * own styles and scripts, and the fonts of the start screen (startScreen.ts), go first.
 */
const startupLinksPlugin: RspackPluginInstance = {
  apply: (compiler) => {
    compiler.hooks.afterEmit.tapPromise("StartupLinks", async (compilation) => {
      const file = path.join(compiler.outputPath, "index.html");
      const html = await readFile(file, "utf8");
      if (!html.includes(STARTUP_LINKS_PLACEHOLDER)) {
        throw new Error("index.html has no place for the links to the startup files");
      }
      const fonts = compilation
        .getAssets()
        .map(({ name }) => name)
        .filter((name) => name.endsWith(".woff2") && !/Italic|Mono/.test(name))
        .map(
          (name) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${name}">`,
        );
      const startup = [...startupAssets(compilation).keys()];
      const links = startup
        .filter((name) => /\.(js|css)$/.test(name) && !html.includes(`"${name}"`))
        .map(
          (name) =>
            `<link rel="preload" as="${name.endsWith(".js") ? "script" : "style"}" fetchpriority="low" href="${name}">`,
        );
      // A link to a source needs the panel area as early as the startup files
      const panelAreaFiles = [...panelAreaAssets(compilation).keys()].filter(
        (name) => /\.(js|css)$/.test(name) && !startup.includes(name),
      );
      const panelAreaLinks = `<script>
      if (new URLSearchParams(location.search).has("ds"))
        for (const href of ${JSON.stringify(panelAreaFiles)})
          document.head.append(Object.assign(document.createElement("link"), {
            rel: "preload", as: href.endsWith(".js") ? "script" : "style", fetchPriority: "low", href,
          }));
    </script>`;
      await writeFile(
        file,
        html.replace(STARTUP_LINKS_PLACEHOLDER, [...fonts, ...links, panelAreaLinks].join("")),
      );
    });
  },
};

/** What search engines and chat apps show for a link to the page. */
function linkPreview(page: { title: string; description: string; url: string; homepage: string }) {
  return `<link rel="canonical" href="${page.url}">
    <meta property="og:type" content="website">
    <meta property="og:title" content="${page.title}">
    <meta property="og:description" content="${page.description}">
    <meta property="og:url" content="${page.url}">
    <meta property="og:image" content="${page.homepage}link-preview.jpg">
    <meta property="og:image:width" content="1280">
    <meta property="og:image:height" content="640">
    <meta name="twitter:card" content="summary_large_image">`;
}

/**
 * The page `pnpm docs:build` fills with each pre-rendered guide page: the app entry's scripts,
 * and placeholders for the page's title, description, styles and markup.
 */
function docsShell(product: ProductInfo) {
  return new rspack.HtmlRspackPlugin({
    filename: "docs/_shell.html",
    chunks: ["main"],
    minify: false,
    templateContent: `<!doctype html>
<html lang="en" data-color-mode="light">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>%TITLE%</title>
    <meta name="description" content="%DESCRIPTION%">
    <meta name="application-name" content="${product.name}">
    ${linkPreview({ title: "%TITLE%", description: "%DESCRIPTION%", url: `${product.homepage}%PATH%`, homepage: product.homepage })}
    <link rel="icon" type="image/png" sizes="32x32" href="../favicon-32x32.png">
    <script>
      global = globalThis;
      // The colors before the first paint, as PanelGuideSite picks them
      let scheme;
      try {
        scheme = localStorage.getItem("panelGuide.colorScheme");
      } catch {}
      if (scheme !== "light" && (scheme === "dark" || matchMedia("(prefers-color-scheme: dark)").matches)) {
        document.documentElement.dataset.colorMode = "dark";
      }
    </script>
    <style>body { margin: 0; background: var(--background-default); }</style>
  </head>
  <body>
    <div id="root"><!--APP--></div>
  </body>
</html>
`,
  });
}

export type ConfigParams = {
  /** Directory to find `entrypoint` and `tsconfig.json`. */
  contextPath: string;
  entrypoint: string;
  /**
   * Emit the page `pnpm docs:build` pre-renders the panel guide (`/docs/*`) into. It loads the
   * app's entry, which hydrates the guide instead of starting the app, so both share every chunk.
   */
  panelGuide?: boolean;
  outputPath: string;
  /** Source map (`devtool`) setting to use for production builds */
  prodSourceMap: Configuration["devtool"];
  /** Set the app version information */
  version: string;
  /** Name and links for the UI, page title and web manifest */
  product: ProductInfo;
};

const devServer: DevServer = {
  // Everything is served from memory; never serve stale files (e.g. a prod sw.js) from disk
  static: false,
  hot: true,
  // The problem and solution are described at <https://github.com/webpack/webpack-dev-server/issues/1604>.
  // When running in dev mode two errors are logged to the dev console:
  //  "Invalid Host/Origin header"
  //  "[WDS] Disconnected!"
  // Since we are only connecting to localhost, DNS rebinding attacks are not a concern during dev
  allowedHosts: "all",
  headers: {
    // Enable cross-origin isolation: https://resourcepolicy.fyi
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-embedder-policy": "credentialless",
  },

  // Pages such as /embed are the app's own index.html, as in production
  historyApiFallback: true,

  client: {
    overlay:
      process.env.DISABLE_OVERLAY === "true"
        ? false
        : {
            runtimeErrors: isOverlayRuntimeError,
          },
  },
};

export const mainConfig =
  (params: ConfigParams) =>
  (env: unknown, argv: RspackArgv): Configuration => {
    const isDev = argv.mode === "development";
    const isServe = argv.env?.RSPACK_SERVE ?? false;

    const title = `${params.product.name}: open MCAP files and ROS bags in your browser`;
    const description =
      "View robot recordings and live data in 3D, on maps, in plots and camera images. Opens MCAP and ROS bags, connects to ROS. Free, open source, no account.";
    const plugins: RspackPluginInstance[] = [];

    // "?raw" imports feed source text to the user script type checker and must stay untouched
    if (isServe) {
      plugins.push(new ReactRefreshRspackPlugin({ resourceQuery: { not: /raw/ } }));
    }

    // Runs on the files on disk after emit, so only for real builds (the dev server serves from memory)
    if (!isDev && !isServe) {
      // First: the other two read the finished index.html
      plugins.push(startupLinksPlugin);
      plugins.push(startupBudgetPlugin);
      // Precache only what the app needs to start (shell, startup and panel area chunks, ~4 MB), so
      // the first visit stays fast. Every other build file is hashed and cached on first use (CacheFirst).
      // index.tsx copies the chunks a first, uncontrolled visit loaded into the same cache, and
      // offlineCopy.ts downloads the rest of ASSET_LIST_FILE in the background, so files and
      // panels that were never opened work offline too.
      // The new version activates once all app windows are closed, or when the user clicks the
      // update button in the app bar (see useServiceWorkerUpdate.ts).
      plugins.push({
        apply: (compiler) => {
          compiler.hooks.afterEmit.tapPromise("GenerateSW", async (compilation) => {
            const names = compilation.getAssets().map((asset) => asset.name);
            // packages/suite-web/.cloudflare/_headers caches these types for a year without revalidating
            const frozen = names.filter(
              (name) =>
                /\.(js|mjs|wasm|woff2|ttf)$/.test(name) &&
                !HASHED_FILE.test(`/${name}`) &&
                !SW_IMPORT_SCRIPTS.includes(name),
            );
            if (frozen.length > 0) {
              throw new Error(
                `Unhashed build files would be cached for a year (see packages/suite-web/.cloudflare/_headers): ${frozen.join(", ")}`,
              );
            }
            const startup = startupAssets(compilation);
            for (const name of startup.keys()) {
              if (
                name.endsWith(".js") &&
                !name.startsWith(`${RUNTIME_CHUNK}.`) &&
                (await readFile(path.join(params.outputPath, name), "utf8")).includes(
                  params.version,
                )
              ) {
                throw new Error(
                  `${name} contains the version, so every update downloads it again. Import APP_VERSION from constants/version.ts instead.`,
                );
              }
            }
            // The panel area too: every source needs it, also offline right after an update
            const precached = new Set([...startup.keys(), ...panelAreaAssets(compilation).keys()]);
            const assetList: AssetList = {
              version: params.version,
              files: names.filter(
                (name) =>
                  HASHED_FILE.test(`/${name}`) && !precached.has(name) && !name.endsWith(".woff2"),
              ),
            };
            // for the update's download progress: the lazy files and the precached ones
            const fileSizes = Object.fromEntries(
              await Promise.all(
                names
                  .filter((name) => HASHED_FILE.test(`/${name}`))
                  .map(async (name) => {
                    const { size } = await stat(path.join(params.outputPath, name));
                    return [name, size] as const;
                  }),
              ),
            );
            // A script, so the service worker always has the list of its own build
            const fileList =
              `self.digitalisBuildFiles = ${JSON.stringify(assetList.files) ?? "[]"};` +
              `self.digitalisFileSizes = ${JSON.stringify(fileSizes) ?? "{}"};`;
            const fileListHash = createHash("sha256").update(fileList).digest("hex").slice(0, 16);
            const fileListScript = `build-files.${fileListHash}.js`;
            await writeFile(path.join(params.outputPath, fileListScript), fileList);
            await writeFile(
              path.join(params.outputPath, ASSET_LIST_FILE),
              JSON.stringify(assetList) ?? "",
            );
            await generateSW({
              globDirectory: params.outputPath,
              globPatterns: [
                "index.html",
                "main.*.js",
                "manifest.webmanifest",
                ...SW_IMPORT_SCRIPTS,
                "favicon*",
                "*icon-*.png",
                // startup waits for every font face (see waitForFonts.ts)
                "*.woff2",
                ...precached,
              ],
              // hashed names change with their content: fetch them as is, so the browser can reuse
              // what the page already downloaded instead of loading every file a second time
              dontCacheBustURLsMatching: /[0-9a-f]{16}\.\w+$/,
              swDest: path.join(params.outputPath, "sw.js"),
              // serve the precached app shell for any navigation (deep links, file_handlers launches)
              navigateFallback: "index.html",
              // static pages of their own: the agent sidebar's login popup and the proxy extension's
              // privacy policy. Cloudflare Pages redirects them to the name without ".html", so match both.
              navigateFallbackDenylist: [
                /\/openrouter-callback(\.html)?(\?|$)/,
                /\/chrome-extension-privacy(\.html)?(\?|$)/,
                // the panel guide's pre-rendered pages
                /^\/docs(\/|\?|$)/,
                // the embed page: the server's response lets other sites frame it, the cached
                // index.html doesn't
                /^\/embed(\/|\?|$)/,
              ],
              // their fetch listeners run before workbox's (see SW_IMPORT_SCRIPTS)
              importScripts: [fileListScript, ...SW_IMPORT_SCRIPTS],
              cleanupOutdatedCaches: true,
              runtimeCaching: [
                {
                  // content-hashed file names never change content, so the cached copy is final.
                  // HASHED_FILE inlined: workbox copies this function's source into sw.js.
                  urlPattern: ({ url, sameOrigin }) =>
                    sameOrigin && /\/[\w.-]*[0-9a-f]{16}\.\w+$/.test(url.pathname),
                  handler: "CacheFirst",
                  options: {
                    cacheName: RUNTIME_CACHE_NAME,
                    // bounds the files kept from older deploys; a full build has ~300
                    expiration: { maxEntries: 1500, purgeOnQuotaError: true },
                    plugins: [
                      {
                        // The host answers unknown paths (e.g. a chunk removed by a newer deploy)
                        // with index.html and status 200. Never cache that as the file.
                        cacheWillUpdate: async ({ response }) =>
                          response.ok &&
                          response.headers.get("content-type")?.startsWith("text/html") !== true
                            ? response
                            : null,
                        // That index.html means the asking page runs an older build whose file is
                        // gone. Tell it, so it switches (recoverFromMissingAssets); a worker can't
                        // reload, so a request from one is reported to every window. Self-contained:
                        // workbox copies this source into sw.js.
                        fetchDidSucceed: async ({ request, response, event }) => {
                          if (
                            response.headers.get("content-type")?.startsWith("text/html") !==
                              true ||
                            // the page's own prefetch (PREFETCH_HEADER), not a file it needs
                            request.headers.has("x-lichtblick-prefetch")
                          ) {
                            return response;
                          }
                          type Client = { type: string; postMessage: (message: unknown) => void };
                          const sw = self as unknown as {
                            clients: { matchAll: (options: { type: string }) => Promise<Client[]> };
                            // sw-worker-owners.js
                            lichtblickOwningWindow?: (
                              clientId: string,
                            ) => Promise<Client | undefined>;
                          };
                          const clientId = (event as { clientId?: string } | undefined)?.clientId;
                          // a worker's request goes to the window that created the worker
                          const owner = clientId
                            ? await sw.lichtblickOwningWindow?.(clientId)
                            : undefined;
                          const direct = owner != undefined;
                          const targets = owner
                            ? [owner]
                            : await sw.clients.matchAll({ type: "window" });
                          for (const target of targets) {
                            target.postMessage({
                              type: "lichtblick.missingAsset",
                              url: request.url,
                              direct,
                            });
                          }
                          return response;
                        },
                      },
                    ],
                  },
                },
              ],
            });
          });
        },
      });
    }

    const appConfig = makeConfig(env, argv, {
      version: params.version,
      product: params.product,
    });

    return {
      name: "main",

      ...appConfig,

      // `rspack serve` compiles lazy imports on first use, and the recompile reloads every open page.
      // E2E tests run in parallel against one dev server, so build everything up front for them.
      ...(process.env.E2E === "true" && { lazyCompilation: false }),
      // Each lazy compile adds modules to the shared split chunks, and their names (derived from
      // the modules they hold) change with it. A page still loading the previous build then asks
      // for chunk files that no longer exist (404, "Chunk is from another build"). Without split
      // chunks every async chunk keeps its name across lazy compiles.
      optimization: {
        ...appConfig.optimization,
        // Kept out of the main script, so that an update doesn't download it again
        ...(isServe
          ? { splitChunks: false }
          : {
              runtimeChunk: { name: RUNTIME_CHUNK },
              splitChunks: {
                ...appConfig.optimization?.splitChunks,
                cacheGroups: {
                  version: {
                    test: /[\\/]constants[\\/]version\.ts$/,
                    chunks: (chunk) => chunk.name === "main",
                    name: RUNTIME_CHUNK,
                    enforce: true,
                  },
                },
              },
            }),
      },

      target: "web",
      context: params.contextPath,
      entry: {
        main: params.entrypoint,
      },
      devtool: isDev ? "eval-cheap-module-source-map" : params.prodSourceMap,
      devServer,

      output: {
        publicPath: "auto",

        // Output filenames should include content hashes in order to cache bust when new versions are available
        filename: isDev ? "[name].js" : "[name].[contenthash].js",

        path: params.outputPath,
        clean: true,
      },

      plugins: [
        ...plugins,
        new rspack.DefinePlugin({
          TAILSCALE_WASM_ASSET: JSON.stringify(tailscaleAsset),
          TAILSCALE_WASM_SIZE: statSync(tailscaleWasm).size,
        }),
        ...(appConfig.plugins ?? []),
        new rspack.CopyRspackPlugin({
          patterns: [
            {
              from: tailscaleWasm,
              to: tailscaleAsset,
              // Level 19 takes 14 s, on a thread beside the build, and is 2 MB smaller than gzip
              transform: async (input) =>
                await promisify(zstdCompress)(input, {
                  params: { [constants.ZSTD_c_compressionLevel]: isDev ? 3 : 19 },
                }),
            },
            ...["LICENSE", "THIRD-PARTY-NOTICES.md"].map((name) => ({
              from: path.join(
                path.dirname(
                  fileURLToPath(import.meta.resolve("@ai-ecoverse/wasm-tailscale/package.json")),
                ),
                name,
              ),
              to: `tailscale/${name}`,
              toType: "file" as const,
            })),
            // Pictures for the install dialog and link previews. No page loads them.
            ...["install-*.jpg", "link-preview.jpg"].map((from) => ({
              from,
              context: path.resolve(import.meta.dirname, "../../../resources"),
            })),
            {
              from: path.resolve(import.meta.dirname, "..", "public"),
              // Name and colors come from package.json productName and the theme palette
              transform: (input, absoluteFilename) =>
                absoluteFilename.endsWith("manifest.webmanifest")
                  ? JSON.stringify({
                      ...(JSON.parse(input.toString()) as Record<string, unknown>),
                      name: params.product.name,
                      short_name: params.product.name,
                      background_color: palette.dark.background.default,
                      theme_color: palette.dark.appBar.main,
                      // Itself, so a tab can tell that the app is installed (useInstallPrompt.ts).
                      // The browser compares the full id, so this works at the homepage only.
                      related_applications: [
                        {
                          platform: "webapp",
                          url: "manifest.webmanifest",
                          id: params.product.homepage,
                        },
                      ],
                    })!
                  : input,
            },
            ...["LICENSE", "THIRD_PARTY_NOTICES"].map((name) => ({
              from: path.resolve(import.meta.dirname, "../../..", name),
              to: name,
              toType: "file" as const,
            })),
          ],
        }),
        ...(params.panelGuide === true ? [docsShell(params.product)] : []),
        new rspack.HtmlRspackPlugin({
          chunks: ["main"],
          // Minifying would strip the default layout placeholder comment below
          minify: false,
          templateContent: `
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
      <meta name="apple-mobile-web-app-capable" content="yes">
      <title>${title}</title>
      <meta name="description" content="${description}">
      ${linkPreview({ title, description, url: params.product.homepage, homepage: params.product.homepage })}
      ${
        // The first start in a browser waits for its answer
        ORGANIZATION_API_URL
          ? `<link rel="preconnect" href="${new URL(ORGANIZATION_API_URL).origin}" crossorigin>`
          : ""
      }
      <link rel="manifest" href="manifest.webmanifest" />
      <meta name="theme-color" media="(prefers-color-scheme: light)" content="${palette.light.appBar.main}" />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content="${palette.dark.appBar.main}" />
      <link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png" />
      <link rel="icon" type="image/png" sizes="32x32" href="favicon-32x32.png" />
      <link rel="icon" type="image/png" sizes="16x16" href="favicon-16x16.png" />
      <style type="text/css" id="loading-styles">
        body {
          margin: 0;
        }
        #start-screen {
          visibility: hidden;
        }
        #root {
          height: 100dvh;
          background-color: ${palette.light.background.default};
          color: ${palette.light.text.primary};
        }
        @media (prefers-color-scheme: dark) {
          #root {
            background-color: ${palette.dark.background.default};
            color: ${palette.dark.text.primary};
          }
        }
      </style>
      <script>
        global = globalThis;
        globalThis.LICHTBLICK_SUITE_DEFAULT_LAYOUT = [/*LICHTBLICK_SUITE_DEFAULT_LAYOUT_PLACEHOLDER*/][0];
      </script>
      ${STARTUP_LINKS_PLACEHOLDER}
    </head>
    <body>
      <div id="root"></div>
      ${startScreen(params.product.name)}
    </body>
  </html>
  `,
        }),
      ],
    };
  };
