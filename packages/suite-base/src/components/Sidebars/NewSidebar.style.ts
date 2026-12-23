// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { keyframes } from "tss-react";
import { makeStyles } from "tss-react/mui";

import { SHEET_RADIUS } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { EASE_OUT, NO_MOTION } from "@digitalis/theme";

const slideIn = keyframes({ from: { opacity: 0, translate: "var(--slide-from) 0" } });
const fadeIn = keyframes({ from: { opacity: 0 } });

export const useStyles = makeStyles()((theme) => ({
  root: {
    backgroundColor: theme.palette.background.paper,
    borderRadius: SHEET_RADIUS,
    [theme.breakpoints.down("sm")]: { borderRadius: 0 },
    // Only the content moves: the panels take their new size once, not on every frame.
    animation: `${slideIn} 220ms ${EASE_OUT}`,
    [NO_MOTION]: { animation: "none" },
  },
  badgeRoot: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
  },
  badge: {
    fontSize: theme.typography.caption.fontSize,
    lineHeight: 0,
    borderRadius: 8,
    transform: "none",
    position: "relative",
  },
  badgeInvisible: {
    display: "none",
  },
  // A status dot sits in the tab's corner, out of the flow: showing or hiding it moves nothing.
  dot: {
    position: "absolute",
    top: 0,
    right: -7,
    width: 6,
    height: 6,
    minWidth: 6,
    borderRadius: 3,
  },
  anchorRight: { "--slide-from": "16px" },
  anchorLeft: { "--slide-from": "-16px" },
  tabs: {
    minHeight: "auto",
    flex: "1 1 auto",
    overflow: "hidden",
    paddingLeft: theme.spacing(0.25),

    // The indicator is a pill behind the active tab that slides to the next one.
    ".MuiTabs-indicator": {
      top: theme.spacing(0.625),
      height: 24,
      borderRadius: 6,
      backgroundColor: theme.palette.action.selected,
      transition: `left 220ms ${EASE_OUT}, width 220ms ${EASE_OUT}`,
      [NO_MOTION]: { transition: "none" },
    },
    ".MuiTab-root": {
      minHeight: 24,
      zIndex: 1,
      minWidth: theme.spacing(4),
      margin: theme.spacing(0.625, 0.125),
      padding: theme.spacing(0, 1),
      color: theme.palette.text.secondary,
      fontSize: "0.75rem",
      fontWeight: 500,
      opacity: 1,
      borderRadius: 6,
      transition: "color 120ms ease",

      "&.Mui-selected": {
        color: theme.palette.text.primary,
      },
    },
  },
  iconButton: {
    padding: theme.spacing(0.91125), // round out the overall height to 30px
    color: theme.palette.text.secondary,
    borderRadius: theme.shape.borderRadius,

    ":hover": {
      color: theme.palette.text.primary,
    },
  },
  tabContent: {
    flex: "auto",
    overflow: "auto",
    // Runs again whenever a tab shows
    animation: `${fadeIn} 160ms ease`,
  },
}));
