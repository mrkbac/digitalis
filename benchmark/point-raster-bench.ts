// SPDX-License-Identifier: MPL-2.0

// GPU frame time of the 3D panel's point raster while the camera orbits one 262k-point lidar
// scan (benchmark/src/gpu/pointRasterBench.ts), in Chromium with WebGPU at a phone's screen size.
//
//   pnpm benchmark:build:prod
//   pnpm benchmark:point-raster [--dir benchmark/.webpack] [--base-dir <other build>]
//     [--width 412 --height 915 --dpr 3] [--size 1.5] [--shape point|surface|cube|sphere] [--rounds 3] [--executable <chromium>]
//
// With --base-dir, runs both builds in alternating rounds and prints head/base ratios. Without a
// GPU, WebGPU runs on SwiftShader (on the CPU): compare builds on one machine, never against fixed
// numbers.

import { chromium } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    dir: { type: "string", default: path.join(import.meta.dirname, ".webpack") },
    "base-dir": { type: "string" },
    width: { type: "string", default: "412" },
    height: { type: "string", default: "915" },
    dpr: { type: "string", default: "3" },
    size: { type: "string", default: "1.5" },
    shape: { type: "string", default: "point" },
    frames: { type: "string", default: "40" },
    points: { type: "string", default: "262144" },
    rounds: { type: "string", default: "3" },
    executable: { type: "string" },
  },
});

type Result = Record<string, number | string>;

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
};

async function serve(dir: string): Promise<{ url: string; close: () => void }> {
  const root = fs.realpathSync(path.resolve(dir));
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    let file = path.join(root, pathname);
    // Resolved, so a link can't lead out of the build either
    const relative = path.relative(root, fs.existsSync(file) ? fs.realpathSync(file) : file);
    const outside =
      relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
    if (outside || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(root, "index.html");
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

async function runOnce(url: string): Promise<Result> {
  const browser = await chromium.launch({
    executablePath: values.executable,
    // Same flags as the web e2e config: without a GPU (Linux CI) WebGPU runs on SwiftShader
    args: [
      "--enable-unsafe-webgpu",
      "--enable-gpu",
      "--enable-features=Vulkan",
      ...(process.platform === "linux"
        ? [
            "--use-vulkan=swiftshader",
            "--use-webgpu-adapter=swiftshader",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
          ]
        : []),
    ],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: Number(values.width), height: Number(values.height) },
      deviceScaleFactor: Number(values.dpr),
    });
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.type() === "warning") {
        console.error(`  [page] ${msg.text().slice(0, 300)}`);
      }
    });
    const query = new URLSearchParams({
      bench: "point-raster",
      size: values.size,
      shape: values.shape,
      frames: values.frames,
      points: values.points,
    });
    await page.goto(`${url}?${query.toString()}`);
    const handle = await page.waitForFunction(
      // Runs in the page, where globalThis is its window
      () => (globalThis as { benchResult?: unknown }).benchResult,
      undefined,
      { timeout: 600_000 },
    );
    return (await handle.jsonValue()) as Result;
  } finally {
    await browser.close();
  }
}

/** Runs again when SwiftShader's adapter wasn't ready; throws after the last failed attempt */
async function run(url: string): Promise<Result> {
  for (let attempt = 0; ; attempt++) {
    const result = await runOnce(url);
    if (result.error == undefined) {
      return result;
    }
    if (attempt === 3) {
      throw new Error(`Benchmark failed: ${String(result.error)}`);
    }
  }
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

async function main(): Promise<void> {
  const head = await serve(values.dir);
  const base = values["base-dir"] != undefined ? await serve(values["base-dir"]) : undefined;
  try {
    const results: Record<"head" | "base", Result[]> = { head: [], base: [] };
    for (let round = 0; round < Number(values.rounds); round++) {
      // Alternate the order so neither build always runs on a warmer machine
      const order = round % 2 === 0 ? (["base", "head"] as const) : (["head", "base"] as const);
      for (const variant of order) {
        const server = variant === "head" ? head : base;
        if (server) {
          const result = await run(server.url);
          console.error(variant, JSON.stringify(result));
          results[variant].push(result);
        }
      }
    }
    const summary: Record<string, Record<string, number | string>> = {};
    for (const variant of ["base", "head"] as const) {
      const rounds = results[variant];
      if (rounds.length === 0) {
        continue;
      }
      const first = rounds[0]!;
      summary[variant] = { canvas: first.canvas!, points: first.points! };
      for (const key of ["p50 frame (ms)", "p95 frame (ms)"]) {
        summary[variant][key] = median(rounds.map((r) => Number(r[key])));
      }
    }
    if (summary.base && summary.head) {
      summary["head/base"] = {};
      for (const key of ["p50 frame (ms)", "p95 frame (ms)"]) {
        summary["head/base"][key] = Number(
          (Number(summary.head[key]) / Number(summary.base[key])).toFixed(2),
        );
      }
    }
    console.log(JSON.stringify(summary, undefined, 2));
  } finally {
    head.close();
    base?.close();
  }
}

await main();
