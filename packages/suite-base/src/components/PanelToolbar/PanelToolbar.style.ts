// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";
import {
  COMPACT_PANELS_ATTRIBUTE,
  FLOATING_TOOLBARS_ATTRIBUTE,
  PANEL_TOOLBAR_HEIGHT,
} from "@digitalis/suite-base/components/PanelToolbar/constants";
import { connectedTab } from "@digitalis/suite-base/components/connectedTab";
import { duration, fontWeight, iconSize } from "@digitalis/theme";

const COMPACT = `[${COMPACT_PANELS_ATTRIBUTE}]`;
const FLOATING = `[${FLOATING_TOOLBARS_ATTRIBUTE}]`;
const PANEL = `.${PANEL_ROOT_CLASS_NAME}`;
/** The hovered panel itself, not a Tab panel around it. */
const HOVERED_PANEL = `${PANEL}:hover:not(:has(${PANEL}:hover))`;
const SELECTED_PANEL = `${PANEL}[data-selected]`;

export const ICON_CLASS = "PanelToolbar-icon";
export const GRIP_CLASS = "PanelToolbar-grip";

export const useStyles = makeStyles()((theme) => ({
  root: {
    transition: `transform ${duration.quick}ms ease-in-out, opacity ${duration.quick}ms ease-in-out`,
    cursor: "auto",
    flex: "0 0 auto",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0, 0.75),
    display: "flex",
    minHeight: PANEL_TOOLBAR_HEIGHT,
    backgroundColor: theme.palette.background.strip,
    width: "100%",
    left: 0,
    zIndex: theme.zIndex.appBar,
    // A layer of its own, so that data changing below it every frame does not redraw its icons
    willChange: "transform",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    position: "relative !important" as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    top: "auto !important" as any,

    [`${COMPACT} &`]: {
      paddingBlock: 0,
      // Topic and path inputs in toolbars would otherwise keep the toolbar at full height.
      // `!important` beats the Autocomplete's own size rules, whatever their specificity.
      ".MuiInputBase-root": { paddingBlock: `${theme.spacing(0.25)} !important` },
    },

    // Every toolbar in such a container floats over its panel and shows while it's hovered.
    [`${FLOATING} &`]: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      position: "absolute !important" as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      top: "0 !important" as any,
      opacity: 0,
    },
    [`${FLOATING} ${HOVERED_PANEL} &:not(${HOVERED_PANEL} ${PANEL} *), ${FLOATING} &:focus-within`]:
      { opacity: 1 },
  },
  // In compact mode a toolbar with only a title floats over the panel and shows while it's hovered.
  floating: {
    [`${COMPACT} &`]: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      position: "absolute !important" as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      top: "0 !important" as any,
      opacity: 0,
      transition: `opacity ${duration.quick}ms ease-in-out`,
    },
    // Only the hovered panel's own toolbar: pointing at a Tab panel's strip shows none of the
    // toolbars of the panels in its tabs.
    [`${COMPACT} ${HOVERED_PANEL} &:not(${HOVERED_PANEL} ${PANEL} *), ${COMPACT} &:focus-within`]: {
      opacity: 1,
    },
  },
  content: {
    display: "flex",
    alignItems: "center",
    alignSelf: "stretch",
    flex: "1 1 auto",
    minWidth: 0,
    overflow: "hidden",
    // Like the toolbar: content sits next to the controls, but when it overflows its start stays.
    justifyContent: "safe flex-end",
  },
  // What the panel is: its icon and title, joined to the content below. An input that picks what
  // the panel shows stands beside it on the strip.
  tab: {
    alignSelf: "flex-end",
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.75),
    flex: "0 1 auto",
    minWidth: 28,
    height: `calc(${PANEL_TOOLBAR_HEIGHT} - 4px)`,
    padding: theme.spacing(0, 1.5, 0, 1),
    color: theme.palette.text.secondary,
    ...connectedTab(theme.palette.background.default),

    [`${SELECTED_PANEL} &:not(${SELECTED_PANEL} ${PANEL} *)`]: {
      color: theme.palette.text.primary,
      [`.${ICON_CLASS}`]: { color: theme.palette.primary.main },
    },
  },
  iconTab: {
    flex: "none",
    padding: theme.spacing(0, 0.75),
  },
  title: {
    fontWeight: fontWeight.medium,
    minWidth: 0,
  },
  spacer: { flex: "auto" },
  // The panel's icon turns into the grip under the pointer, in the same place.
  grip: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    flex: "none",
    alignSelf: "stretch",
    fontSize: iconSize.base,

    "& > *": { transition: `opacity ${duration.quick}ms ease` },
  },
  draggable: {
    cursor: "grab",
    [`& > .${GRIP_CLASS}:not(:only-child)`]: { position: "absolute", opacity: 0 },
    [`header:hover & > .${GRIP_CLASS}`]: { opacity: 1 },
    [`header:hover & > .${ICON_CLASS}`]: { opacity: 0 },
  },
}));
