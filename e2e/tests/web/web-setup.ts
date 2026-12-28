// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as playwright from "@playwright/test";
import type { FullConfig } from "@playwright/test";

import { STORAGE_STATE } from "./playwright.config";

async function webSetup(config: FullConfig): Promise<void> {
  console.debug("Running web setup...");

  // A run of one browser (--project) may have only that one installed
  const { defaultBrowserType = "chromium", baseURL } = config.filteredProjects[0].use;
  const browser = await playwright[defaultBrowserType].launch();
  const page = await browser.newPage();

  if (!baseURL) {
    throw new Error("Web baseURL not defined");
  }

  await page.goto(baseURL);
  await page.waitForTimeout(1000);

  await page.context().storageState({
    path: STORAGE_STATE,
  });

  await browser.close();
}

export default webSetup;
