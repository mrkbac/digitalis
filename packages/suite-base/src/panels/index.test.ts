// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { TFunction } from "i18next";

import { getBuiltin } from "./index";

describe("built-in panels", () => {
  it("each has a catalog thumbnail (draw it in ci/panel-thumbnails.ts)", () => {
    const t = ((key: string) => key) as unknown as TFunction<"panels">;
    const missing = getBuiltin(t)
      .filter((panel) => panel.thumbnail == undefined)
      .map((panel) => panel.type);
    expect(missing).toEqual([]);
  });
});
