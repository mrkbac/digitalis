// SPDX-License-Identifier: MPL-2.0

import { ListSubheader, MenuItem, Typography } from "@mui/material";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";

import { useTailscaleAccount } from "./TailscaleAccount";

const useStyles = makeStyles()({
  user: {
    // The section title is uppercase; a login name is shown as written
    textTransform: "none",
    letterSpacing: "normal",
  },
});

export default function TailscaleMenu({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { classes } = useStyles();
  const { t } = useTranslation("openDialog");
  const { status, server, start, logout } = useTailscaleAccount();
  const context = server ? "headscale" : undefined;
  useEffect(() => {
    start();
  }, [start]);

  // The menu stays open while asking: closing it would unmount this, and the question with it.
  const [confirm, confirmModal] = useConfirm();
  function signOut() {
    void confirm({
      title: t("tailscaleLogoutTitle", { context }),
      prompt: t("tailscaleLogoutPrompt"),
      ok: t("tailscaleLogout", { context }),
      variant: "danger",
    }).then((action) => {
      if (action === "ok") {
        logout();
        onClose();
      }
    });
  }

  // The question stays up whatever the status does meanwhile (e.g. the session drops).
  return (
    <>
      <ListSubheader>
        {server ? "Headscale" : "Tailscale"}
        {server && (
          <Typography className={classes.user} variant="body2" noWrap title={server}>
            {new URL(server).host}
          </Typography>
        )}
        {status?.user && (
          <Typography className={classes.user} variant="body2" noWrap title={status.user}>
            {status.user}
          </Typography>
        )}
      </ListSubheader>
      {items()}
      {confirmModal}
    </>
  );

  function items(): React.JSX.Element {
    if (status?.error) {
      return (
        <>
          <MenuItem disabled>{t(status.error)}</MenuItem>
          <MenuItem onClick={start}>{t("tailscaleRetry", { context })}</MenuItem>
          {(status.error === "tailscaleStorageError" ||
            (server && status.user && status.error !== "tailscaleFailed")) && (
            <MenuItem onClick={signOut}>{t("tailscaleLogout", { context })}</MenuItem>
          )}
        </>
      );
    }
    if (status?.state !== "Running") {
      if (status?.state === "NeedsMachineAuth") {
        return <MenuItem disabled>{t("tailscaleApproval", { context })}</MenuItem>;
      }
      if (status?.login) {
        return (
          <MenuItem component="a" href={status.login} target="_blank" rel="noopener noreferrer">
            {t("tailscaleLogin", { context })}
          </MenuItem>
        );
      }
      if (status?.state === "LoggedOut") {
        return <MenuItem onClick={start}>{t("tailscaleLogin", { context })}</MenuItem>;
      }
      return <MenuItem disabled>{t("tailscaleStarting", { context })}</MenuItem>;
    }
    return <MenuItem onClick={signOut}>{t("tailscaleLogout", { context })}</MenuItem>;
  }
}
