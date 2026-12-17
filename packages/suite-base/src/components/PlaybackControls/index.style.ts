// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

export const useStyles = makeStyles()((theme) => ({
  root: {
    display: "flex",
    flexDirection: "column",
    padding: theme.spacing(0.5, 1, 1, 1),
    // Keeps its height in a flex column of panels.
    flexShrink: 0,
    position: "relative",
    backgroundColor: theme.palette.background.paper,
    borderTop: `1px solid ${theme.palette.divider}`,
    zIndex: 100000,
    overflowX: "auto",
  },
  // A narrow window keeps one row: the time field gives up width (ending in "…") before buttons do.
  // A thumb-sized target each, so reaching for pause doesn't seek
  transport: {
    "@media (pointer: coarse)": { "& > button": { minWidth: 44, minHeight: 44 } },
  },
  shrinkTime: {
    minWidth: 0,
    "& *": { minWidth: 0 },
    // A plain block would let the text field keep its content width past the form.
    "& form": { display: "flex" },
    "& > :has(form), & form > *": { flexGrow: 1 },
    // The copy and format buttons are hidden until the field is tapped: give their room to the time.
    // Collapsed, not display: none, so the format menu (in a portal) can return focus on close.
    "& form:not(:focus-within) button": {
      width: 0,
      minWidth: 0,
      padding: 0,
      margin: 0,
      overflow: "hidden",
      opacity: 0,
    },
    "& input": { textOverflow: "ellipsis" },
  },
  scrubberWrapper: {
    position: "sticky",
    top: 0,
    right: 0,
    left: 0,
  },
}));
