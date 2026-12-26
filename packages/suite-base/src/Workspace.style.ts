// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { COMPACT_PANELS_STYLE } from "@digitalis/suite-base/components/PanelToolbar/constants";

export const useStyles = makeStyles()((theme) => ({
  container: {
    width: "100%",
    height: "100%",
    display: "flex",
    flexDirection: "column",
    position: "relative",
    flex: "1 1 100%",
    outline: "none",
    overflow: "hidden",
    backgroundColor: theme.palette.background.canvas,
    ...COMPACT_PANELS_STYLE,
  },
  /** The panels' area. The start page covers only it, so the sidebars (the agent) stay usable. */
  layoutArea: {
    position: "relative",
    display: "grid",
    gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)",
    minWidth: 0,
    minHeight: 0,
    overflow: "hidden",
  },
  /** A narrow window's panel tabs. */
  panelBar: {
    flexShrink: 0,
    // An on-screen keyboard can leave too little height: the field typed in needs it more
    "@media (max-height: 420px)": {
      "*:has(:is(input:not([type=checkbox], [type=radio]), textarea):focus) + &": {
        // Not display: none, which would scroll the tabs back to the start
        height: 0,
        overflow: "hidden",
        visibility: "hidden",
      },
    },
  },
}));
