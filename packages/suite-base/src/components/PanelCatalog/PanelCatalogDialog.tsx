// SPDX-License-Identifier: MPL-2.0

import { IconButton, Typography } from "@mui/material";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { NARROW_FULL_SCREEN_PAPER } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { CloseIcon } from "@digitalis/theme/src/icons";

const useStyles = makeStyles()((theme) => ({
  paper: NARROW_FULL_SCREEN_PAPER,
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
