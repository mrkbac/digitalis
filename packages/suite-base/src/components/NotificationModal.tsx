// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useMemo } from "react";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { DialogTitle, IconButton, Typography } from "@digitalis/suite-base/ui";
import { NotificationMessage } from "@digitalis/suite-base/util/sendNotification";
import { useTheme } from "@digitalis/theme";
import { CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./NotificationModal.module.css";

export default function NotificationModal({
  notification: { details, message, severity, subText },
  onRequestClose,
}: {
  notification: NotificationMessage;
  onRequestClose?: () => void;
}): React.ReactElement {
  const theme = useTheme();

  const displayPropsBySeverity = {
    error: theme.palette.error.main,
    warn: theme.palette.warning.main,
    info: theme.palette.info.main,
  };

  const detailsElement = useMemo(() => {
    if (details instanceof Error) {
      return <div className={classes.text}>{details.stack}</div>;
    } else if (details != undefined && details !== "") {
      return (
        <Typography style={{ whiteSpace: "pre-line" /* allow newlines in the details message */ }}>
          {details}
        </Typography>
      );
    } else if (subText) {
      return undefined;
    }

    return "No details provided";
  }, [details, subText]);

  return (
    <Dialog classes={{ paper: classes.paper }} fullWidth open onClose={() => onRequestClose?.()}>
      <DialogTitle style={{ color: displayPropsBySeverity[severity] }}>{message}</DialogTitle>
      <div className={classes.container}>
        {subText && <Typography style={{ marginBottom: theme.spacing(3) }}>{subText}</Typography>}
        {detailsElement}
      </div>
      <IconButton
        aria-label="close"
        onClick={() => onRequestClose?.()}
        className={classes.iconButton}
      >
        <CloseIcon />
      </IconButton>
    </Dialog>
  );
}
