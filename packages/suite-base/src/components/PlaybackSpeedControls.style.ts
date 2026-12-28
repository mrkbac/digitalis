// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { fontSize, fontWeight } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  speedText: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.regular,
    marginRight: theme.spacing(0.25),
    fontVariantNumeric: "tabular-nums",
    // As wide as the longest speed ("0.01×"), so that changing it moves nothing beside it
    minWidth: "4.75ch",
    textAlign: "end",
  },
  // The bar of a narrow window has no room for both the longest speed and an arrow
  arrow: {
    display: "flex",
    [theme.breakpoints.down("sm")]: { display: "none" },
  },
  paper: {
    width: 300,
    padding: theme.spacing(1.5, 2, 2),
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(1),
    borderRadius: Number(theme.shape.borderRadius) * 2,
  },
  title: {
    lineHeight: 1,
    letterSpacing: "0.08em",
  },
  value: {
    fontWeight: fontWeight.strong,
    lineHeight: 1,
    fontVariantNumeric: "tabular-nums",
  },
  stepButton: {
    border: `1px solid ${theme.palette.divider}`,
    marginBottom: theme.spacing(2), // align with the track, above the mark labels
  },
  slider: {
    // Keep the thumb and the edge labels clear of the −/+ buttons.
    marginInline: theme.spacing(1),
    '& .MuiSlider-markLabel[data-index="0"]': {
      transform: "translateX(-25%)",
    },
    '& .MuiSlider-markLabel[data-index="4"]': {
      transform: "translateX(-75%)",
    },
    "& .MuiSlider-thumb": {
      width: 14,
      height: 14,
    },
    "& .MuiSlider-markLabel": {
      fontSize: fontSize.small,
      color: theme.palette.text.secondary,
      top: 26,
    },
    "& .MuiSlider-mark": {
      height: 6,
      width: 1,
      backgroundColor: theme.palette.text.disabled,
    },
  },
  preset: {
    padding: theme.spacing(0.25, 0),
    fontSize: fontSize.base,
    fontVariantNumeric: "tabular-nums",
    textTransform: "none",
  },
}));
