// SPDX-License-Identifier: MPL-2.0

import { MenuItem } from "@mui/material";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";

import { useTailscaleAccount } from "./TailscaleAccount";

export default function TailscaleMenu({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation("openDialog");
  const { status, start, logout } = useTailscaleAccount();
  useEffect(() => {
    start();
  }, [start]);

  // The menu stays open while asking: closing it would unmount this, and the question with it.
  const [confirm, confirmModal] = useConfirm();
  function signOut() {
    void confirm({
      title: t("tailscaleLogoutTitle"),
      prompt: t("tailscaleLogoutPrompt"),
      ok: t("tailscaleLogout"),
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
      {items()}
      {confirmModal}
    </>
  );

  function items(): React.JSX.Element {
    if (status?.error) {
      return (
        <>
          <MenuItem disabled>{t(status.error)}</MenuItem>
          <MenuItem onClick={start}>{t("tailscaleRetry")}</MenuItem>
          {status.error === "tailscaleStorageError" && (
            <MenuItem onClick={signOut}>{t("tailscaleLogout")}</MenuItem>
          )}
        </>
      );
    }
    if (status?.state !== "Running") {
      if (status?.state === "NeedsMachineAuth") {
        return <MenuItem disabled>{t("tailscaleApproval")}</MenuItem>;
      }
      if (status?.login) {
        return (
          <MenuItem component="a" href={status.login} target="_blank" rel="noopener noreferrer">
            {t("tailscaleLogin")}
          </MenuItem>
        );
      }
      if (status?.state === "LoggedOut") {
        return <MenuItem onClick={start}>{t("tailscaleLogin")}</MenuItem>;
      }
      return <MenuItem disabled>{t("tailscaleStarting")}</MenuItem>;
    }
    return <MenuItem onClick={signOut}>{t("tailscaleLogout")}</MenuItem>;
  }
}
