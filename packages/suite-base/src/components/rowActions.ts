// SPDX-License-Identifier: MPL-2.0

import type { Theme } from "@mui/material";
import { CSSObject } from "tss-react";

import { radius } from "@digitalis/theme";

/**
 * Style of a row whose actions (`selector`) show while it is pointed at or focused. They stay
 * reachable with Tab, and always show on a touch screen, where nothing hovers.
 */
export function rowActionsOnHover(selector: string): CSSObject {
  return {
    "@media (hover: hover)": {
      [`&:not(:hover, :focus-within) ${selector}`]: { opacity: 0 },
    },
  };
}

/**
 * Lights up a row of a list or tree in `color`: rounded and clear of the list's edges, as in menus.
 * Drawn behind the row's content, which stays where it is. Rows with a line between them, as in
 * tables, light up from edge to edge with a plain background instead.
 */
export function rowHighlight(theme: Theme, color: string): CSSObject {
  return {
    position: "relative",
    isolation: "isolate",
    "&::before": {
      content: '""',
      position: "absolute",
      inset: theme.spacing(0, 0.5),
      zIndex: -1,
      borderRadius: radius.control,
      backgroundColor: color,
      pointerEvents: "none",
    },
  };
}
