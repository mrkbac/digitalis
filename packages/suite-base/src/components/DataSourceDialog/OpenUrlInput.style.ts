// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { inputBaseClasses } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import { controlHeight, fontMonospace, fontSize } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  row: {
    [theme.breakpoints.down("sm")]: { flexWrap: "wrap" },
  },
  large: {
    [`& .${inputBaseClasses.root}`]: {
      fontSize: fontSize.reading,
      paddingInline: theme.spacing(1.5),
    },
    [theme.breakpoints.up("sm")]: { minHeight: controlHeight.touch },
  },
  input: {
    flex: "auto",
    minWidth: 0,
    // On a phone the buttons leave no room for the box: they go below it
    [theme.breakpoints.down("sm")]: { flexBasis: "100%" },
    // Match the buttons' height, which the row stretches to
    "& .MuiInputBase-root": { height: "100%" },
  },
  adornment: {
    gap: theme.spacing(0.5),
    maxWidth: "60%",
  },
  topMatch: {
    minWidth: 0,
  },
  button: {
    flex: "none",
    whiteSpace: "nowrap",
  },
  help: {
    padding: theme.spacing(0.5),
  },
  helpTooltip: {
    maxWidth: 420,
  },
  code: {
    fontFamily: fontMonospace,
  },
}));
