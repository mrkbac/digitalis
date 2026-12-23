// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { customTypography, duration, fontSize } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  root: {
    position: "fixed",
    zIndex: theme.zIndex.tooltip,
    maxWidth: 620,
    maxHeight: 480,
    overflow: "auto",
    padding: theme.spacing(1, 1.5),
    transition: `opacity ${duration.base}ms ease`,
    scrollbarColor: `${theme.palette.action.disabled} ${theme.palette.action.hover}`,
    "&::-webkit-scrollbar": {
      width: 16,
      height: 16,
    },
    "&::-webkit-scrollbar-track": {
      background: theme.palette.action.hover,
      borderRadius: theme.shape.borderRadius,
    },
    "&::-webkit-scrollbar-thumb": {
      background: theme.palette.action.disabled,
      borderRadius: theme.shape.borderRadius,
      border: `2px solid ${theme.palette.background.paper}`,
      "&:hover": {
        background: theme.palette.action.active,
      },
    },
  },
  entitySection: {
    marginBottom: theme.spacing(0.75),
    "&:last-child": {
      marginBottom: 0,
    },
  },
  entityId: {
    fontWeight: theme.typography.fontWeightMedium,
    color: theme.palette.info.main,
    fontSize: fontSize.base,
    display: "block",
  },
  topicLine: {
    color: theme.palette.text.secondary,
    fontSize: fontSize.small,
    marginBottom: theme.spacing(0.25),
    display: "block",
  },
  divider: {
    margin: theme.spacing(0.75, 0),
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    marginTop: theme.spacing(0.25),
  },
  tableRow: {
    "&:nth-of-type(odd)": {
      backgroundColor: theme.palette.action.hover,
    },
  },
  keyCell: {
    color: theme.palette.text.secondary,
    fontSize: fontSize.base,
    whiteSpace: "nowrap",
    paddingRight: theme.spacing(2),
    paddingTop: 1,
    paddingBottom: 1,
    verticalAlign: "top",
  },
  valueCell: {
    fontSize: fontSize.base,
    fontFamily: customTypography.fontMonospace,
    textAlign: "right",
    wordBreak: "break-all",
    paddingTop: 1,
    paddingBottom: 1,
  },
  pinHint: {
    fontSize: fontSize.small,
    color: theme.palette.text.disabled,
    textAlign: "center",
    marginTop: theme.spacing(0.75),
    fontStyle: "italic",
    display: "block",
  },
}));
