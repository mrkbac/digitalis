// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { defineConfig, devices } from "@playwright/test";

const URL = "http://localhost:8080";
export const STORAGE_STATE = "e2e/tmp/web-session.json";

const sharedUse = {
  baseURL: URL,
  storageState: STORAGE_STATE,
  trace: "on-first-retry",
  video: "retain-on-failure",
  screenshot: "only-on-failure",
} as const;

// Firefox and WebKit draw on the CPU, which leaves CI's machines too slow for two tests at once
const slowDrawing = {
  workers: 1,
  timeout: 60 * 1000,
  expect: { timeout: 15 * 1000 },
};

// Tests that can't run outside Chromium, by title or file name. Not a list of known bugs: a new
// test runs everywhere until it proves that it can't.
const CHROMIUM_ONLY = [
  // Folder pickers, PWA file handlers and tab capture exist only in Chromium
  /loads, restores, reloads, and forgets a disk extension/,
  /sandboxed-extension\.web/,
  /local-model-assets\.web/,
  /ros-workspace-resources\.web/,
  /opens \.mcap and \.bag files launched/,
  /record-video\.web/,
  // Touch gestures, window sizes and network limits go through Chromium's DevTools protocol
  /reads a held pixel/,
  /one finger pauses following/,
  /drags a frame's handles with a finger/,
  /seek-preview-phone\.web/,
  /native window resizing/,
  /stays responsive on a slow link/,
  // Playwright's wheel events look like a trackpad's in the other browsers, which pans in 3D
  /shared-map\.web/,
  // Compares boxes to the pixel: Firefox rounds them, WebKit's scrollbar makes them narrower
  /log-repeats-phone\.web/,
];

const NOT_IN_FIREFOX = [
  // Playwright can't close a context that had a Picture-in-Picture window
  /Picture-in-Picture monitor/,
  /always-on-top PiP/,
];

const NOT_IN_WEBKIT = [
  // Playwright's WebKit has no WebGPU on Linux (Safari has it)
  /reads the depth of a pixel/,
  /shows a GeoTIFF in the Map and 3D/,
  /keeps the 3D canvas/,
  /drags a frame's handles with the mouse/,
  /measures letters outside of branches/,
  /inspect-topic-settings\.web/,
  // Its private windows, which Playwright tests in, have no storage for files
  /finishes a live recording the app was closed on/,
  /keeps a clip/,
  // WebKit ignores scrollbar-gutter once ::-webkit-scrollbar is styled
  /sidebar-scrollbar\.web/,
  // It merges the fast mouse moves of these tests into one
  /panning pauses following/,
  /fills panel slots .* inside a Tab panel/,
];

export default defineConfig({
  globalSetup: require.resolve("./web-setup.ts"),
  reporter: process.env.CI
    ? [["json", { outputFile: "../../reports/web/results.json" }], ["list"]]
    : [
        ["html", { outputFolder: "../reports/web", open: "never", title: "Web E2E Tests" }],
        ["json", { outputFile: "../reports/web/results.json" }],
        ["list"],
      ],
  timeout: 30 * 1000,
  testDir: "./",
  webServer: {
    command: "DISABLE_OVERLAY=true E2E=true pnpm web:serve",
    url: URL,
    timeout: 3 * 60 * 1000,
  },
  projects: [
    {
      name: "web-chromium",
      use: {
        ...sharedUse,
        headless: true,
        ...devices["Desktop Chrome"],
        // The 3D panel needs WebGPU: the full Chromium build in new headless mode has it (the
        // default headless shell doesn't), and Linux CI has no GPU, so it uses SwiftShader's Vulkan
        channel: "chromium",
        launchOptions: {
          args: [
            "--enable-unsafe-webgpu",
            // Headless Chromium disables the GPU process, which WebGPU (even SwiftShader) needs
            "--enable-gpu",
            "--enable-features=Vulkan",
            "--use-vulkan=swiftshader",
            "--use-webgpu-adapter=swiftshader",
            // Without a display (no xvfb), the GPU process also needs SwiftShader GL to start
            ...(process.platform === "linux"
              ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
              : []),
          ],
        },
      },
    },
    {
      name: "web-firefox",
      grepInvert: [...CHROMIUM_ONLY, ...NOT_IN_FIREFOX],
      ...slowDrawing,
      use: {
        ...sharedUse,
        ...devices["Desktop Firefox"],
        // Headless Firefox has no WebGL without a GPU; under xvfb it draws with Mesa
        headless: process.platform !== "linux",
        launchOptions: {
          firefoxUserPrefs: {
            // Firefox ships WebGPU on Windows and macOS, not yet on Linux
            "dom.webgpu.enabled": true,
            "gfx.webgpu.ignore-blocklist": true,
          },
        },
      },
    },
    {
      name: "web-webkit",
      grepInvert: [...CHROMIUM_ONLY, ...NOT_IN_WEBKIT],
      ...slowDrawing,
      use: { ...sharedUse, ...devices["Desktop Safari"] },
    },
  ],
});
