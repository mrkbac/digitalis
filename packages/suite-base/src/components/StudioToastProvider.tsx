// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Grow, IconButton } from "@mui/material";
import {
  SnackbarProvider,
  SnackbarKey,
  useSnackbar,
  MaterialDesignContent,
  CustomContentProps,
} from "notistack";
import { PropsWithChildren, Ref } from "react";
import { makeStyles } from "tss-react/mui";

import { APP_BAR_HEIGHT } from "@digitalis/suite-base/components/AppBar/constants";
import { fontSize, iconSize, radius } from "@digitalis/theme";
import {
  CloseIcon,
  ErrorIcon,
  InfoIcon,
  SuccessIcon,
  WarningIcon,
} from "@digitalis/theme/src/icons";

const useStyles = makeStyles<void, "icon" | "dismissButton">()((theme, _params, classes) => ({
  icon: {},
  dismissButton: {
    color: theme.palette.text.secondary,

    "svg:not(.MuiSvgIcon-root)": {
      fontSize: fontSize.title,
    },
  },
  root: {
    "#notistack-snackbar": {
      padding: 0,
      gap: theme.spacing(0.75),
    },
    "&.notistack-MuiContent": {
      padding: theme.spacing(0.5, 1.5, 0.5, 1),
      fontSize: theme.typography.body2.fontSize,
      backgroundColor: theme.palette.background.menu,
      color: theme.palette.text.primary,
      borderRadius: radius.sheet,
      boxShadow: theme.palette.elevation.float,
    },
    // A sheet like every other one; only the icon has the color of the kind of message.
    "&.notistack-MuiContent-default": {
      [`.${classes.icon}`]: { color: theme.palette.text.secondary },
    },
    "&.notistack-MuiContent-success": {
      [`.${classes.icon}`]: { color: theme.palette.success.main },
    },
    "&.notistack-MuiContent-error": {
      [`.${classes.icon}`]: { color: theme.palette.error.main },
    },
    "&.notistack-MuiContent-info": {
      [`.${classes.icon}`]: { color: theme.palette.info.main },
    },
    "&.notistack-MuiContent-warning": {
      [`.${classes.icon}`]: { color: theme.palette.warning.main },
    },
  },
}));

const useContainerStyles = makeStyles()({
  // eslint-disable-next-line tss-unused-classes/unused-classes
  containerAnchorOriginTopCenter: {
    "&.notistack-SnackbarContainer": { top: APP_BAR_HEIGHT },
  },
});

const CloseSnackbarAction = ({ id }: { id: SnackbarKey }) => {
  const { closeSnackbar } = useSnackbar();
  const { classes } = useStyles();
  return (
    <IconButton
      size="small"
      className={classes.dismissButton}
      onClick={() => {
        closeSnackbar(id);
      }}
    >
      <CloseIcon style={{ fontSize: iconSize.base }} />
    </IconButton>
  );
};

function Snackbar(props: CustomContentProps & { ref?: Ref<HTMLDivElement> }): React.JSX.Element {
  const { classes } = useStyles();
  return <MaterialDesignContent {...props} className={classes.root} />;
}

export default function StudioToastProvider({ children }: PropsWithChildren): React.JSX.Element {
  const { classes: containerClasses } = useContainerStyles();
  const { classes } = useStyles();

  return (
    <SnackbarProvider
      Components={{
        default: Snackbar,
        error: Snackbar,
        success: Snackbar,
        warning: Snackbar,
        info: Snackbar,
      }}
      action={(id) => <CloseSnackbarAction id={id} />}
      iconVariant={{
        default: <InfoIcon fontSize="small" className={classes.icon} />,
        info: <InfoIcon fontSize="small" className={classes.icon} />,
        error: <ErrorIcon fontSize="small" className={classes.icon} />,
        warning: <WarningIcon fontSize="small" className={classes.icon} />,
        success: <SuccessIcon fontSize="small" className={classes.icon} />,
      }}
      anchorOrigin={{
        vertical: "top",
        horizontal: "center",
      }}
      maxSnack={5}
      preventDuplicate
      TransitionComponent={Grow}
      classes={containerClasses}
      domRoot={document.body}
    >
      {children}
    </SnackbarProvider>
  );
}
