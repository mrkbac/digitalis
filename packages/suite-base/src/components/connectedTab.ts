// SPDX-License-Identifier: MPL-2.0

import type { Theme } from "@mui/material";

import { radius } from "@digitalis/theme";

/** The well shows this much above the shown tab, in px. */
export const TAB_INSET = 4;
/** How far the curves reach past the tab, in px. */
export const SHOULDER = radius.control;

const shoulder = (corner: "0 0" | "100% 0", surface: string) =>
  `radial-gradient(circle at ${corner}, transparent ${SHOULDER - 0.5}px, ${surface} ${SHOULDER}px)`;

/**
 * The tab of what a sheet shows. It has the color of the content below it and two curved
 * shoulders, so that tab and content are one shape on the well (`background.well`) behind them.
 */
export const connectedTab = (surface: string) =>
  ({
    position: "relative",
    backgroundColor: surface,
    borderRadius: `${radius.sheet}px ${radius.sheet}px 0 0`,
    // Its text stays in line with that of the tabs beside it, which are centered in the well
    paddingBottom: TAB_INSET,

    "&::before, &::after": {
      content: '""',
      position: "absolute",
      bottom: 0,
      width: SHOULDER,
      height: SHOULDER,
      pointerEvents: "none",
    },
    "&::before": { right: "100%", backgroundImage: shoulder("0 0", surface) },
    "&::after": { left: "100%", backgroundImage: shoulder("100% 0", surface) },
  }) as const;

/** The shown tab where another row of tabs lies below: with nothing to join, it is a shape of its own. */
export const detachedTab = {
  borderRadius: radius.sheet,
  marginBottom: TAB_INSET / 2,
  paddingBottom: 0,
  "&::before, &::after": { display: "none" },
} as const;

/** A tab beside the shown one: a quiet pill that fills on hover. */
export const restingTab = (theme: Theme) =>
  ({
    color: theme.palette.text.secondary,
    borderRadius: radius.control,
    "&:hover": { color: theme.palette.text.primary, backgroundColor: theme.palette.action.hover },
  }) as const;
