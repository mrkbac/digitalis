// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import CloseIcon from "@mui/icons-material/Close";
import { Dialog, IconButton, Typography } from "@mui/material";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

const useStyles = makeStyles()((theme) => ({
  // The theme's dialog paper is inset and rounded: undo that, like PanelDocs' narrow paper
  paper: {
    height: "100%",
    maxHeight: "none",
    borderRadius: 0,
    border: "none",
    // Full screen under a notch (viewport-fit=cover): keep the close button and search reachable
    padding:
      "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)",
    boxSizing: "border-box",
  },
  header: {
    display: "flex",
    alignItems: "center",
    padding: theme.spacing(1, 1, 0, 2),
  },
  title: { flex: 1 },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    // Finger-sized rows, tall enough for the description under the title
    ".MuiListItemButton-root": { minHeight: 44, height: "auto", cursor: "pointer" },
  },
}));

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
  const { classes } = useStyles();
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
