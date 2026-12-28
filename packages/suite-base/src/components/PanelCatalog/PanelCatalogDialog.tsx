// SPDX-License-Identifier: MPL-2.0

import { useId } from "react";
import { useTranslation } from "react-i18next";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { IconButton, Typography } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

import classes from "./PanelCatalogDialog.module.css";

/** The panel catalog as a full-screen page: a narrow window's popovers have no room for it. */
export function PanelCatalogDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation("panelToolbar");
  const titleId = useId();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen
      classes={{ paper: classes.paper }}
      aria-labelledby={titleId}
    >
      <div className={classes.header}>
        <Typography id={titleId} variant="h4" className={classes.title}>
          {title}
        </Typography>
        <IconButton onClick={onClose} aria-label={t("close")}>
          <CloseIcon />
        </IconButton>
      </div>
      <div className={classes.body}>{children}</div>
    </Dialog>
  );
}
