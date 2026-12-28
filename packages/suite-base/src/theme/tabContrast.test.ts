// SPDX-License-Identifier: MPL-2.0

import { getContrastRatio } from "@mui/material";

import { createMuiTheme } from "@digitalis/theme";

describe("tabs", () => {
  it.each(["light", "dark"] as const)("are readable on both wells in the %s theme", (mode) => {
    const { background, text } = createMuiTheme(mode).palette;
    for (const well of [background.well, background.deepWell]) {
      expect(getContrastRatio(text.secondary, String(well))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
