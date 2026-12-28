// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  SnackbarProvider,
  SnackbarKey,
  useSnackbar,
  MaterialDesignContent,
  CustomContentProps,
} from "notistack";
import { PropsWithChildren, Ref } from "react";

import { IconButton } from "@digitalis/suite-base/ui";
import { iconSize } from "@digitalis/theme";
import {
  CloseIcon,
  ErrorIcon,
  InfoIcon,
  SuccessIcon,
  WarningIcon,
} from "@digitalis/theme/src/icons";

import containerClasses from "./StudioToastProvider.Container.module.css";
import classes from "./StudioToastProvider.module.css";

const CloseSnackbarAction = ({ id }: { id: SnackbarKey }) => {
  const { closeSnackbar } = useSnackbar();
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
  return <MaterialDesignContent {...props} className={classes.root} />;
}

export default function StudioToastProvider({ children }: PropsWithChildren): React.JSX.Element {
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
      classes={containerClasses}
      domRoot={document.body}
    >
      {children}
    </SnackbarProvider>
  );
}
