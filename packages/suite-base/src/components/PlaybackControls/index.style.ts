// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { lighten } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import { SHEET_GAP, SHEET_RADIUS } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { swapInStyle } from "@digitalis/theme";

/** Playback bar content widths (px, inside its padding) below which the speed and then the step buttons give way to the time. */
const HIDE_SPEED_BELOW = 406;
const HIDE_STEP_BELOW = 356;

export const useStyles = makeStyles()((theme) => ({
  root: {
    display: "flex",
    flexDirection: "column",
    padding: theme.spacing(0.25, 1, 0.75, 1),
    margin: SHEET_GAP,
    borderRadius: SHEET_RADIUS,
    boxShadow: theme.palette.elevation.sheet,
    [theme.breakpoints.down("sm")]: { margin: 0, borderRadius: 0 },
    // Keeps its height in a flex column of panels.
    flexShrink: 0,
    position: "relative",
    backgroundColor: theme.palette.background.side,
    zIndex: 100000,
    overflowX: "auto",
    // The controls below drop out by the bar's own width, also where it is narrow in a wide window.
    containerType: "inline-size",
  },
  cutAnchor: { position: "relative", height: 0, zIndex: 100001 },
  cutCard: {
    position: "absolute",
    bottom: theme.spacing(0.5),
    left: "50%",
    transform: "translateX(-50%)",
    width: "min(560px, 100% - 16px)",
    padding: theme.spacing(0.5, 1, 0.5, 1.5),
    borderRadius: SHEET_RADIUS,
    backgroundColor: theme.palette.background.menu,
    boxShadow: theme.palette.elevation.float,
    "&:empty": { display: "none" },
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
    "& form button": { flexShrink: 0 },
    // Copying is also in the format menu: the copy button only shows while the time is edited.
    "& form:not(:focus-within) .copy-time": { display: "none" },
    "& input": { textOverflow: "ellipsis" },
  },
  // Too narrow for the whole clock time: speed (keys still change it), then stepping, give way.
  speed: {
    display: "flex",
    [`@container (max-width: ${HIDE_SPEED_BELOW - 0.05}px)`]: { display: "none" },
  },
  step: {
    [`@container (max-width: ${HIDE_STEP_BELOW - 0.05}px)`]: { display: "none" },
  },
  playButton: {
    borderRadius: "50%",
    width: 32,
    height: 32,
    color: theme.palette.accent.onFill,
    backgroundColor: theme.palette.accent.fill,
    "&:hover": { backgroundColor: lighten(theme.palette.accent.fill, 0.15) },
    "&.Mui-disabled": { backgroundColor: theme.palette.action.selected },
    svg: swapInStyle,
  },
  tools: { minWidth: 0 },
  // Next to the step buttons, taking the room the other tools leave
  stepBy: { flex: 1, minWidth: 0, display: "flex" },
  scrubberWrapper: {
    position: "sticky",
    top: 0,
    right: 0,
    left: 0,
  },
}));
