// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { alpha, GlobalStyles, Theme } from "@mui/material";
import { PropsWithChildren } from "react";
import { makeStyles } from "tss-react/mui";

import {
  DIVIDER_LINE_SHOWN,
  SELECTED_EDGE_TRANSITION,
  SELECTED_EDGE_VAR,
  quietSelectedEdge,
  SHEET_RADIUS,
  dividerLine,
} from "@digitalis/suite-base/components/PanelToolbar/constants";
import {
  JUNCTION_ACTIVE_CLASS,
  SASH_DRAG_ATTRIBUTE,
} from "@digitalis/suite-base/components/sashIntersection";
import "@digitalis/suite-base/styles/assets/inter.css";
import "@digitalis/suite-base/styles/assets/plex-mono.css";
import { customTypography, fontWeight, radius } from "@digitalis/theme";

const useStyles = makeStyles()(({ breakpoints, palette, shape, typography }) => ({
  root: {
    // container styling
    height: "100%",
    width: "100%",
    display: "flex",
    flexDirection: "column",
    position: "relative",
    flex: "1 1 100%",
    overflow: "hidden",
    background: palette.background.default,
    color: palette.text.primary,
    font: "inherit",
    fontSize: typography.body2.fontSize,
    fontFeatureSettings: customTypography.fontFeatureSettings,
    fontFamily: typography.body2.fontFamily,
    fontWeight: typography.body2.fontWeight,
    zIndex: 0,

    // Prevent scroll "bouncing" since the app workspace is not scrollable. Allows individual
    // scrollable elements to be scrolled without the whole page moving (even if they don't
    // preventDefault on scroll events).
    overscrollBehavior: "none",

    // https://github.com/necolas/normalize.css/blob/master/normalize.css#L12
    lineHeight: 1.15,

    /// --- child and element styling follows ---
    "code, pre, tt": {
      fontFamily: customTypography.fontMonospace,
      overflowWrap: "break-word",
    },
    mark: {
      color: palette.info.main,
      fontWeight: fontWeight.strong,
      backgroundColor: "transparent",
    },
    // The browser draws this × in blue
    "input::-webkit-search-cancel-button": { filter: "grayscale(1)" },
    div: {
      "::-webkit-scrollbar": {
        width: 6,
        height: 6,
      },
      "::-webkit-scrollbar-corner": {
        background: "transparent",
      },
      "::-webkit-scrollbar-track": {
        background: "transparent",
      },
      "::-webkit-scrollbar-thumb": {
        background: palette.action.focus,
        borderRadius: radius.item,
      },
    },
    "p:not([class^=Mui])": {
      margin: "1em 0",

      "&:last-child": {
        marginBottom: 0,
      },
    },
    "b, strong": {
      fontWeight: fontWeight.strong,
    },
    canvas: {
      outline: "none",
    },
    th: {
      textAlign: "inherit",
    },

    // Panel layout (dockview). The tab strip only shows for groups with several panels; panels
    // draw their own toolbar.
    ".dockview-theme-lichtblick": {
      colorScheme: palette.mode,
      "--dv-group-view-background-color": palette.background.canvas,
      "--dv-tabs-and-actions-container-background-color": palette.background.well,
      "--dv-tabs-and-actions-container-height": "28px",
      "--dv-tabs-and-actions-container-font-size": "12px",
      "--dv-tab-font-size": "12px",
      "--dv-tab-margin": "0",
      "--dv-tab-divider-color": palette.divider,
      "--dv-activegroup-visiblepanel-tab-background-color": palette.background.default,
      "--dv-activegroup-hiddenpanel-tab-background-color": palette.background.well,
      "--dv-inactivegroup-visiblepanel-tab-background-color": palette.background.default,
      "--dv-inactivegroup-hiddenpanel-tab-background-color": palette.background.well,
      "--dv-activegroup-visiblepanel-tab-color": palette.text.primary,
      "--dv-activegroup-hiddenpanel-tab-color": palette.text.secondary,
      "--dv-inactivegroup-visiblepanel-tab-color": palette.text.primary,
      "--dv-inactivegroup-hiddenpanel-tab-color": palette.text.secondary,
      "--dv-separator-border": "transparent",
      "--dv-paneview-header-border-color": palette.divider,
      "--dv-sash-color": "transparent",
      "--dv-active-sash-color": "transparent",
      "--dv-drag-over-background-color": alpha(palette.primary.main, 0.2),
      "--dv-drag-over-border-color": palette.primary.main,
      "--dv-edge-dock-indicator-color": palette.primary.main,
      "--dv-icon-hover-background-color": palette.action.hover,
      "--dv-tabs-container-scrollbar-color": palette.action.disabled,
      "--dv-scrollbar-background-color": palette.action.disabled,
      "--dv-overlay-z-index": 999,
      "--dv-border-radius": "0px",
      "--dv-tab-border-radius": "0px",
      "--dv-sash-border-radius": "2px",
      "--dv-dropdown-border-radius": `${shape.borderRadius}px`,
      "--dv-spacing-padding": "0px",
      "--dv-floating-border": `1px solid ${palette.divider}`,
      "--dv-floating-group-border": "none",
      "--dv-drag-over-border": "none",
      "--dv-transition-duration": "0.1s",

      // A sash hovered or dragged along with another at a junction shows as active, like the pressed one.
      ".dv-horizontal > .dv-sash-container > .dv-sash::after": dividerLine(palette, "vertical"),
      ".dv-vertical > .dv-sash-container > .dv-sash::after": dividerLine(palette, "horizontal"),
      [`.dv-sash-container > .dv-sash:not(.dv-disabled):is(:hover, :active, .${JUNCTION_ACTIVE_CLASS})::after`]:
        DIVIDER_LINE_SHOWN,
      // While a split is dragged, its cursor shows wherever the pointer goes.
      [`&[${SASH_DRAG_ATTRIBUTE}] *`]: {
        cursor: "inherit !important",
      },

      ".dv-groupview": {
        borderRadius: SHEET_RADIUS,
        backgroundColor: palette.background.default,
        backgroundClip: "padding-box",
      },
      // A border rather than `elevation.sheet`: the layout clips whatever is drawn outside a
      // group, and an overlay inside it slows down every frame of the panel below. Only shown
      // groups have one: the place kept for a panel in another window has no size to put it on.
      ".dv-view.visible > .dv-groupview": { border: `1px solid ${palette.elevation.edge}` },
      // The selected panel's border and its outline (PanelRoot) are one line.
      ".dv-view.visible > .dv-groupview:has([data-selected])": {
        borderColor: `var(${SELECTED_EDGE_VAR}, ${palette.accent.edge})`,
        transition: SELECTED_EDGE_TRANSITION,
        // Behind the smoothed edge between the two in the corners
        background: `var(${SELECTED_EDGE_VAR}, ${palette.accent.edge})`,
        "--panel-outline-inset": "-1px",
      },
      // One orange line at a time: while a divider shows its own, the selected panel goes without.
      "&:has(.dv-sash:not(.dv-disabled):is(:hover, :active))": {
        [SELECTED_EDGE_VAR]: quietSelectedEdge(palette),
      },
      // The panels in the tabs of a Tab panel have borders of their own.
      ".dv-view.visible > .dv-groupview:has([data-tab-strip])": {
        border: "none",
        backgroundColor: palette.background.well,
        "--panel-outline-inset": "0px",
      },
      // One Tab panel in another lies on the same well: it has no edge to round.
      ".dv-groupview .dv-groupview:has([data-tab-strip])": { borderRadius: 0 },
      // A narrow window has no gaps between its parts, so nothing to round there.
      [breakpoints.down("sm")]: {
        ".dv-groupview, .dv-view.visible > .dv-groupview": { borderRadius: 0, border: "none" },
      },
      // Panels fill their group, like they did in the mosaic window body.
      ".dv-react-part": {
        display: "flex",
        width: "100%",
        height: "100%",
      },
    },
  },
}));

/**
 * Page-wide element styles. Global rather than on the root, since menus and dialogs render
 * outside it; every page (app, panel guide, /embed, panel windows) gets them from here.
 */
const pageStyles = (theme: Theme) => ({
  "html, body": {
    boxSizing: "border-box" as const,
    margin: 0,
    padding: 0,
    // https://github.com/necolas/normalize.css/blob/master/normalize.css#L12
    lineHeight: 1.15,
  },
  // Zero specificity, so components' own box-sizing (e.g. MUI's content-box inputs) wins.
  "*, *:before, *:after": {
    boxSizing: "inherit" as const,
  },
  // Thin, themed scrollbars everywhere, including menus and dialogs outside the root.
  "::-webkit-scrollbar": { width: 6, height: 6 },
  "::-webkit-scrollbar-corner, ::-webkit-scrollbar-track": { background: "transparent" },
  "::-webkit-scrollbar-thumb": {
    background: theme.palette.action.focus,
    borderRadius: radius.item,
  },
  body: {
    background: theme.palette.background.default,
    color: theme.palette.text.primary,
    font: "inherit",
    fontFamily: theme.typography.body2.fontFamily,
    fontFeatureSettings: theme.typography.body2.fontFeatureSettings,
    fontSize: theme.typography.body2.fontSize,
    fontWeight: theme.typography.body2.fontWeight,
  },
});

export default function CssBaseline(props: PropsWithChildren): React.JSX.Element {
  const { classes } = useStyles();

  return (
    <div className={classes.root}>
      <GlobalStyles styles={pageStyles} />
      {props.children}
    </div>
  );
}
