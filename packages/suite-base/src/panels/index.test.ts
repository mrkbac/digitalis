/** @vitest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { TFunction } from "i18next";
import fs from "node:fs";
import path from "node:path";

import { getBuiltin } from "./index";

describe("built-in panels", () => {
  it("each has a catalog thumbnail (draw it in ci/panel-thumbnails.ts)", () => {
    const t = ((key: string) => key) as unknown as TFunction<"panels">;
    const missing = getBuiltin(t)
      .filter((panel) => panel.thumbnail == undefined)
      .map((panel) => panel.type);
    expect(missing).toEqual([]);
  });

  it("thumbnails are valid standalone SVG, which an <img> needs to show them", () => {
    const files = fs.globSync("*/thumbnail.svg", { cwd: import.meta.dirname });
    expect(files.length).toBeGreaterThan(0);
    const invalid = files.filter((file) => {
      const text = fs.readFileSync(path.join(import.meta.dirname, file), "utf8");
      const doc = new DOMParser().parseFromString(text, "image/svg+xml");
      return doc.querySelector("parsererror") != undefined;
    });
    expect(invalid).toEqual([]);
  });
});
