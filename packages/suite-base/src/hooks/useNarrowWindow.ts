// SPDX-License-Identifier: MPL-2.0

import { useMediaQuery } from "@mui/material";

/**
 * Whether the window is too small for tiled panels: a phone, or a desktop window made small. The
 * app then shows one panel at a time and sidebars as pages over the panels. Tablets keep tiles.
 */
export function useNarrowWindow(): boolean {
  return useMediaQuery("(max-width: 599.95px), (max-height: 499.95px)", { noSsr: true });
}
