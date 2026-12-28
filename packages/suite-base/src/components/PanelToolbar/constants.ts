// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { Palette } from "@mui/material";
import { createContext } from "react";
import type { CSSObject } from "tss-react";

import { duration, radius } from "@digitalis/theme";

const PANEL_TOOLBAR_MIN_HEIGHT = 30;
const COMPACT_PANEL_TOOLBAR_HEIGHT = 24;

/** Set on the workspace while the compact panels app setting is on. */
export const COMPACT_PANELS_ATTRIBUTE = "data-compact-panels";

/** CSS height of a panel toolbar; smaller in compact mode. */
export const PANEL_TOOLBAR_HEIGHT = `var(--panel-toolbar-height, ${PANEL_TOOLBAR_MIN_HEIGHT}px)`;

/**
 * CSS height a toolbar with only a title takes from its panel: none in compact mode, where it
 * floats over the panel.
 */
export const PANEL_TITLE_TOOLBAR_SPACE = `var(--panel-title-toolbar-space, ${PANEL_TOOLBAR_MIN_HEIGHT}px)`;

/**
 * CSS height of the floating toolbar over a panel with only a title (none outside compact mode).
 * Controls drawn over the top of a panel go this far down so the toolbar doesn't cover them.
 */
export const PANEL_FLOATING_TOOLBAR_HEIGHT = "var(--panel-floating-toolbar-height, 0px)";

/** Workspace styles that turn compact panels on. */
export const COMPACT_PANELS_STYLE = {
  [`&[${COMPACT_PANELS_ATTRIBUTE}]`]: {
    "--panel-toolbar-height": `${COMPACT_PANEL_TOOLBAR_HEIGHT}px`,
    "--panel-title-toolbar-space": "0px",
    "--panel-floating-toolbar-height": `${COMPACT_PANEL_TOOLBAR_HEIGHT}px`,
  },
};

/** Set on a container (e.g. the Stack panel) whose panels' toolbars all float and show on hover. */
export const FLOATING_TOOLBARS_ATTRIBUTE = "data-floating-toolbars";

/** Container styles for {@link FLOATING_TOOLBARS_ATTRIBUTE}: panels give their toolbars no space. */
export const FLOATING_TOOLBARS_STYLE = {
  "--panel-title-toolbar-space": "0px",
  "--panel-floating-toolbar-height": `var(--panel-toolbar-height, ${PANEL_TOOLBAR_MIN_HEIGHT}px)`,
};

/**
 * Where a panel's controls go instead of its toolbar: the narrow window's bottom bar. The panel's
 * name is in that bar already, so the panel gets no title row. Only the shown panel's controls go
 * there: a panel switched away from keeps running for a moment (PanelLayout's host grace).
 */
export const NarrowToolbarSlotContext = createContext<
  { slot: HTMLElement | null; shownId: string | undefined } | undefined
>(undefined);

/** Space between the sheets (panels, sidebars) of the workspace, in px. */
export const SHEET_GAP = 3;
export const SHEET_RADIUS = radius.sheet;

/**
 * Styles for the `::after` of a divider that can be moved: a line with round ends that fills the
 * gap and stops before the rounded corners of the panels. Shown while it is pointed at or moved.
 */
export function dividerLine(palette: Palette, direction: "vertical" | "horizontal"): CSSObject {
  const length = `calc(100% - ${2 * SHEET_RADIUS}px)`;
  return {
    content: "''",
    position: "absolute",
    top: "50%",
    left: "50%",
    translate: "-50% -50%",
    width: direction === "vertical" ? SHEET_GAP : length,
    height: direction === "vertical" ? length : SHEET_GAP,
    borderRadius: radius.round,
    backgroundColor: palette.accent.edge,
    pointerEvents: "none",
    opacity: 0,
    transition: `opacity ${duration.quick}ms ease`,
  };
}
/** Added to a divider's `::after` while it is pointed at or moved. */
export const DIVIDER_LINE_SHOWN = { opacity: 1, transitionDelay: `${duration.quick}ms` } as const;
/** CSS variable that replaces the orange edge of the selected panel while a divider is lit. */
export const SELECTED_EDGE_VAR = "--selected-panel-edge";
/** Its value then: the hairline of the other panels, but opaque, since the edge has two layers. */
export const quietSelectedEdge = ({ background, text }: Palette): string =>
  `color-mix(in srgb, ${text.primary} 10%, ${background.default})`;
/** Goes along with the divider's line, so that crossing a divider changes nothing. */
export const SELECTED_EDGE_TRANSITION = `border-color ${duration.quick}ms ease ${duration.quick}ms`;
