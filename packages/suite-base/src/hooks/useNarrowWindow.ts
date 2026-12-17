// SPDX-License-Identifier: MPL-2.0

import { useMediaQuery } from "@mui/material";

// The theme's breakpoints.down("sm") (599.95px), written out: not every tree has a ThemeProvider.
const NARROW_QUERY = "(max-width: 599.95px), (max-height: 499.95px) and (pointer: coarse)";

/**
 * Whether the window is too small for tiled panels: a phone (either way round), or a desktop
 * window made narrow. The app then shows one panel at a time and sidebars as pages over the
 * panels. A short desktop window (devtools docked) and tablets keep tiles.
 */
export function useNarrowWindow(): boolean {
  return useMediaQuery(NARROW_QUERY, { noSsr: true });
}

/**
 * Paper of a dialog that a narrow window shows full screen (`fullScreen`). The theme's dialog paper
 * is inset, rounded and bordered; a page fills the window and keeps its controls clear of a notch
 * (viewport-fit=cover).
 */
export const NARROW_FULL_SCREEN_PAPER = {
  height: "100%",
  maxHeight: "none",
  borderRadius: 0,
  border: "none",
  padding:
    "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)",
  boxSizing: "border-box",
} as const;
