// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { AppBar as MuiAppBar } from "@mui/material";
import { PropsWithChildren } from "react";
import { makeStyles } from "tss-react/mui";

import { APP_BAR_HEIGHT } from "./constants";

const useStyles = makeStyles()((theme) => {
  return {
    root: {
      gridArea: "appbar",
      boxShadow: "none",
      backgroundColor: theme.palette.appBar.main,
      borderBottom: "none",
      color: theme.palette.appBar.text,
      height: APP_BAR_HEIGHT,

      // Installed PWA with window controls overlay: keep clear of the OS window controls.
      paddingLeft: "env(titlebar-area-x, 0)",
      paddingRight: "calc(100% - env(titlebar-area-x) - env(titlebar-area-width))",
      WebkitAppRegion: "drag", // drag the installed app by its title bar
    },
  };
});

export function AppBarContainer(props: PropsWithChildren): React.JSX.Element {
  const { children } = props;
  const { classes } = useStyles();

  return (
    <MuiAppBar
      className={classes.root}
      position="relative"
      color="inherit"
      elevation={0}
      data-tourid="app-bar"
    >
      {children}
    </MuiAppBar>
  );
}
