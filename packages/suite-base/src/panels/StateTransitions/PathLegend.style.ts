// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0
import { buttonClasses } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import { rowActionsOnHover } from "@digitalis/suite-base/components/rowActions";
import { parseColor } from "@digitalis/suite-base/util/parseColor";
import { fontMonospace, fontSize, fontWeight } from "@digitalis/theme";

export default makeStyles<void, "dismissIcon">()((theme, _params, classes) => ({
  chartOverlay: {
    position: "absolute",
    paddingTop: theme.spacing(0.5),
    top: 0,
    left: 0,
    right: 0,
    pointerEvents: "none",
  },
  row: {
    position: "relative",
    paddingInline: theme.spacing(1, 0.5),
    pointerEvents: "none",
  },
  laneLabel: {
    position: "absolute",
    right: theme.spacing(1),
    transform: "translateY(-50%)",
    fontFamily: fontMonospace,
    fontSize: fontSize.small,
    lineHeight: 1,
    paddingInline: theme.spacing(0.25),
    borderRadius: 2,
    backgroundColor: parseColor(theme.palette.background.paper).alpha(0.67).toRgbString(),
    whiteSpace: "nowrap",
    maxWidth: "30%",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  dragging: {
    opacity: 0.5,
  },
  dismissIcon: {
    paddingInline: theme.spacing(0.5),
    minWidth: "auto !important",
  },
  buttonGroup: {
    ...rowActionsOnHover(`.${classes.dismissIcon}`),
    minWidth: "auto",
    textAlign: "left",
    pointerEvents: "auto",
    fontWeight: fontWeight.regular,
    maxWidth: "100%",

    [`.${buttonClasses.root}`]: {
      backgroundColor: parseColor(theme.palette.background.paper).alpha(0.67).toRgbString(),
      paddingBlock: theme.spacing(0.25),
      borderColor: theme.palette.background.paper,

      "&:hover": {
        backgroundImage: `linear-gradient(to right, ${theme.palette.action.hover}, ${theme.palette.action.hover})`,
      },
    },
    [`.${buttonClasses.endIcon}`]: {
      opacity: 0.8,
      marginLeft: theme.spacing(0.5),
      marginRight: theme.spacing(-0.75),
    },
  },
}));
