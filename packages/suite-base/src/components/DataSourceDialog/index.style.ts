// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { fontWeight } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  page: {
    height: "100%",
    width: "100%",
    maxWidth: 1600,
    margin: "0 auto",
    overflow: "auto",
    gap: theme.spacing(1.5),
    padding: theme.spacing(2, 3, 0.5),

    [theme.breakpoints.down("md")]: {
      padding: theme.spacing(1.5, 1.5, 0.5),
    },
  },
  welcome: {
    maxWidth: 1040,
    gap: theme.spacing(2),
    [theme.breakpoints.up("md")]: { paddingTop: "7vh" },
  },
  hero: {
    fontWeight: fontWeight.strong,
    textWrap: "balance",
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
    gap: theme.spacing(1),
    borderTop: `1px solid ${theme.palette.divider}`,
    paddingTop: theme.spacing(0.5),
  },
  spacer: {
    // Also in the tab row, whose children keep their size
    "&&": { flex: "auto" },
  },
}));
