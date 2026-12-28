// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { inputBaseClasses } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import { controlHeight, fontSize, fontWeight } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  page: {
    height: "100%",
    width: "100%",
    // One width for every view, so that switching between them moves nothing
    maxWidth: 1200,
    margin: "0 auto",
    overflow: "auto",
    gap: theme.spacing(1.5),
    padding: theme.spacing(2, 3, 0.5),

    [theme.breakpoints.down("md")]: {
      padding: theme.spacing(1.5, 1.5, 0.5),
    },
  },
  welcome: {
    gap: theme.spacing(2),
    [theme.breakpoints.up("md")]: { paddingTop: "7vh" },
  },
  hero: {
    fontWeight: fontWeight.strong,
    whiteSpace: "nowrap",
    flex: "none",
    [theme.breakpoints.down("sm")]: { order: -2 },
  },
  tabRow: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    minHeight: 30,
    // A narrow screen scrolls the row sideways instead of breaking labels over two lines.
    overflowX: "auto",
    scrollbarWidth: "none",
    "& > *": { flex: "none" },
    "& .MuiToggleButton-root, & .MuiButton-root": { whiteSpace: "nowrap" },
    // On a phone the box has its buttons below it, except in the Live view: above them the tabs
    // stay under the finger that switches views.
    [theme.breakpoints.down("sm")]: { order: -1 },
  },
  // As high as the box of the other views
  liveSearch: {
    flex: "none",
    [`& .${inputBaseClasses.root}`]: {
      height: "100%",
      fontSize: fontSize.reading,
      paddingInline: theme.spacing(1.5),
    },
    [theme.breakpoints.up("sm")]: { minHeight: controlHeight.touch },
  },
  recents: {
    flex: "none",
    // Leave the rest of the page to the catalog
    maxHeight: "40%",
    minHeight: 0,
  },
  recentsFull: {
    flex: 1,
    minHeight: 0,
  },
  recentList: {
    overflowY: "auto",
    marginInline: theme.spacing(-0.5),
  },
  showAllRecents: {
    alignSelf: "flex-start",
  },
  recentListItem: {
    // Show pin/remove actions on hover; pinned items always show their pin
    "& .recent-action": { opacity: 0 },
    "&:hover .recent-action, &:focus-within .recent-action": { opacity: 1 },
    // A touch screen has no hover to reveal them.
    "@media (hover: none)": { "& .recent-action": { opacity: 1 } },
  },
  footer: {
    // Stays at the bottom however little the page above shows.
    marginTop: "auto",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    rowGap: theme.spacing(1),
    borderTop: `1px solid ${theme.palette.divider}`,
    paddingTop: theme.spacing(0.5),

    // MUI's minimum width would push a short label's row onto a second line on a phone.
    "& .MuiButton-root": { minWidth: 0 },
  },
  askAgentLabel: { [theme.breakpoints.down("sm")]: { display: "none" } },
  spacer: {
    // Also in the tab row, whose children keep their size
    "&&": { flex: "auto" },
  },
}));
