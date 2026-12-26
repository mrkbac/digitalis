// SPDX-License-Identifier: MPL-2.0

import { alpha, type Theme } from "@mui/material";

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

/** What a tab beside the shown one lights up: clear of its neighbors and of their shoulders. */
export const tabHighlight = (surface: string) =>
  ({
    content: '""',
    position: "absolute",
    inset: `0 ${SHOULDER}px`,
    zIndex: -1,
    borderRadius: radius.control,
    // On its way to the color of the shown tab, but never as strong
    backgroundColor: alpha(surface, 0.6),
    pointerEvents: "none",
  }) as const;

/** A tab beside the shown one, whose surface is `surface`: quiet text with a pill on hover. */
export const restingTab = (theme: Theme, surface: string) =>
  ({
    position: "relative",
    isolation: "isolate",
    color: theme.palette.text.secondary,
    borderRadius: radius.control,
    "&:hover": { color: theme.palette.text.primary },
    "&:hover::before": tabHighlight(surface),
  }) as const;
