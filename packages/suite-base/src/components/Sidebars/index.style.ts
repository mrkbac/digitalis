// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
import { makeStyles } from "tss-react/mui";

import { SHEET_GAP } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { duration } from "@digitalis/theme";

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
    backgroundColor: theme.palette.background.paper,
  },
  workspace: { padding: `0 ${SHEET_GAP}px` },
  besideActivityBar: { paddingLeft: 0 },
  resizeHandle: {
    flex: "none",
    width: SHEET_GAP,
    cursor: "col-resize",
    transition: `background-color ${duration.quick}ms ease ${duration.quick}ms`,
    borderRadius: 2,
    position: "relative",
    zIndex: 1,
    touchAction: "none",

    // A wider invisible hit area around the 1px line
    "&::before": {
      content: "''",
      position: "absolute",
      inset: "0 -2px",
    },
    "&:hover, &:active": {
      backgroundColor: theme.palette.accent.edge,
    },
  },
}));
