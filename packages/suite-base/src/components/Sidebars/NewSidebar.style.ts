// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { tabsClasses } from "@mui/material";
import { keyframes } from "tss-react";
import { makeStyles } from "tss-react/mui";

import { SHEET_RADIUS } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { connectedTab, restingTab } from "@digitalis/suite-base/components/connectedTab";
import {
  EASE_OUT,
  NO_MOTION,
  duration,
  fontSize,
  fontWeight,
  iconSize,
  radius,
} from "@digitalis/theme";

const slideIn = keyframes({ from: { opacity: 0, translate: "var(--slide-from) 0" } });
const fadeIn = keyframes({ from: { opacity: 0 } });

export const useStyles = makeStyles()((theme) => ({
  root: {
    backgroundColor: theme.palette.background.side,
    borderRadius: SHEET_RADIUS,
    margin: 1,
    boxShadow: theme.palette.elevation.sheet,
    [theme.breakpoints.down("sm")]: { borderRadius: 0, margin: 0, boxShadow: "none" },
    // Only the content moves: the panels take their new size once, not on every frame.
    animation: `${slideIn} ${duration.slow}ms ${EASE_OUT}`,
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
    borderRadius: radius.sheet,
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
    borderRadius: radius.item,
  },
  anchorRight: { "--slide-from": "16px" },
  anchorLeft: { "--slide-from": "-16px" },
  header: {
    flex: "none",
    display: "flex",
    alignItems: "center",
    height: 34,
    backgroundColor: theme.palette.background.well,
    paddingRight: theme.spacing(0.5),
  },
  tabs: {
    minHeight: "auto",
    height: "100%",
    flex: "1 1 auto",
    overflow: "hidden",

    [`.${tabsClasses.list}`]: {
      height: "100%",
      alignItems: "center",
      paddingInline: theme.spacing(0.75),
    },
    [`.${tabsClasses.indicator}`]: { display: "none" },
    ".MuiTab-root": {
      minHeight: 24,
      height: 24,
      minWidth: theme.spacing(4),
      // The same for the shown tab: choosing one must not push the others
      padding: theme.spacing(0, 1.5),
      fontSize: fontSize.base,
      fontWeight: fontWeight.medium,
      opacity: 1,
      overflow: "visible",

      "&:not(.Mui-selected)": restingTab(theme, theme.palette.background.side!),
      "&.Mui-selected": {
        color: theme.palette.text.primary,
        height: 30,
        alignSelf: "flex-end",
        ...connectedTab(theme.palette.background.side!),
      },
    },
  },
  iconButton: {
    flex: "none",
    padding: theme.spacing(0.5),
    fontSize: iconSize.base,
    color: theme.palette.text.secondary,
    borderRadius: radius.control,

    ":hover": {
      color: theme.palette.text.primary,
    },
  },
  tabContent: {
    flex: "auto",
    overflow: "auto",
    // The pages scroll themselves and keep the space for their scrollbar
    // Runs again whenever a tab shows
    animation: `${fadeIn} ${duration.base}ms ease`,
  },
}));
