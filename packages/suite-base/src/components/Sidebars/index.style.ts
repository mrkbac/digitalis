// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
import { keyframes } from "tss-react";
import { makeStyles } from "tss-react/mui";

import {
  DIVIDER_LINE_SHOWN,
  SELECTED_EDGE_VAR,
  quietSelectedEdge,
  SHEET_GAP,
  dividerLine,
} from "@digitalis/suite-base/components/PanelToolbar/constants";
import { EASE_OUT, NO_MOTION, duration } from "@digitalis/theme";

const pageIn = keyframes({ from: { translate: "var(--slide-from) 0" } });
const pageOut = keyframes({ to: { translate: "var(--slide-from) 0" } });
const slideOut = keyframes({ to: { opacity: 0, translate: "var(--slide-to) 0" } });
const fadeIn = keyframes({ from: { opacity: 0 } });
const fadeOut = keyframes({ to: { opacity: 0 } });

/** How long a closed sidebar stays to move out, in ms. */
export const LEAVE_MS = duration.base;

export const useStyles = makeStyles()((theme) => ({
  children: {
    flex: "1 1 0",
    minWidth: 0,
    // One grid cell stretches the content to the full width and height.
    display: "grid",
    gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)",
    overflow: "hidden",
  },
  // Keeps z-indexes in the content (the Open screen is a modal) under a narrow window's sidebar.
  coveredChildren: {
    isolation: "isolate",
  },
  sidebar: {
    flex: "none",
    minWidth: 0,
    display: "grid",
    gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)",
    overflow: "hidden",
  },
  narrowSidebar: {
    position: "absolute",
    inset: 0,
    zIndex: 2,
    backgroundColor: theme.palette.background.side,
    // A whole page: it comes in from its edge, and leaves the same way
    animation: `${pageIn} ${duration.slow}ms ${EASE_OUT}`,
    [NO_MOTION]: { animation: `${fadeIn} ${duration.base}ms ease` },
    "&& > *": { animation: "none" },
  },
  left: { "--slide-from": "-100%", "--slide-to": "-16px" },
  right: { "--slide-from": "100%", "--slide-to": "16px" },
  // Over the panels, which have their new size already
  leaving: {
    position: "absolute",
    insetBlock: 0,
    zIndex: 2,
    pointerEvents: "none",
    animation: `${slideOut} ${duration.quick}ms ease forwards`,
    [NO_MOTION]: { animation: `${fadeOut} ${duration.quick}ms ease forwards` },
  },
  leavingLeft: { left: SHEET_GAP },
  leavingRight: { right: SHEET_GAP },
  narrowLeaving: {
    pointerEvents: "none",
    animation: `${pageOut} ${LEAVE_MS}ms ${EASE_OUT} forwards`,
    [NO_MOTION]: { animation: `${fadeOut} ${duration.quick}ms ease forwards` },
  },
  workspace: {
    padding: `0 ${SHEET_GAP}px`,
    "&:has(> [role=separator]:is(:hover, :active))": {
      [SELECTED_EDGE_VAR]: quietSelectedEdge(theme.palette),
    },
  },
  resizeHandle: {
    flex: "none",
    width: SHEET_GAP,
    cursor: "col-resize",
    position: "relative",
    zIndex: 1,
    touchAction: "none",

    // A wider invisible hit area around the line
    "&::before": {
      content: "''",
      position: "absolute",
      inset: "0 -3px",
    },
    "&::after": dividerLine(theme.palette, "vertical"),
    "&:hover::after, &:active::after": DIVIDER_LINE_SHOWN,
  },
}));
