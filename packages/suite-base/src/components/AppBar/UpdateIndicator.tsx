// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";

import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { useServiceWorkerUpdate } from "@digitalis/suite-base/hooks/useServiceWorkerUpdate";
import { CircularProgress } from "@digitalis/suite-base/ui";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { useTheme } from "@digitalis/theme";
import { DownloadIcon, RefreshIcon, SyncIcon } from "@digitalis/theme/src/icons";

import { AppBarIconButton } from "./AppBarIconButton";
import classes from "./UpdateIndicator.module.css";

/**
 * Shows a button in the app bar while a newer version is available; clicking it updates. While that
 * version still downloads, a gray ring in the button's place shows how far it is. A window
 * left on the old build after another window updated shows a plain reload arrow instead.
 */
export function UpdateIndicator(): React.JSX.Element | undefined {
  const { t } = useTranslation("appBar");
  const { t: tCommands } = useTranslation("commandPalette");
  const theme = useTheme();
  const available = useServiceWorkerUpdate();
  useContributeCommands(() =>
    available && available.kind !== "downloading"
      ? [
          {
            id: "help.update",
            title: tCommands("updateNow"),
            group: tCommands("groupHelp"),
            keywords: ["upgrade", "version", "reload"],
            run: available.update,
          },
        ]
      : [],
  );

  if (!available) {
    return undefined;
  }

  if (available.kind === "downloading") {
    const { percent } = available;
    const text = (
      <>
        <b>{t("updateDownloading")}</b>
        {percent != undefined && <span className={classes.percent}> {percent}%</span>}
        <br />
        {t("updateDownloadingDescription")}
      </>
    );
    return (
      <AppBarIconButton
        title={text}
        aria-label={t("updateDownloading")}
        data-testid="update-download"
        // a finger has no hover to read the tooltip
        onClick={() => {
          showToast(text, { variant: "info", key: "update-download", autoHideDuration: 3000 });
        }}
      >
        <span className={classes.download}>
          <CircularProgress
            className={classes.ring}
            color="inherit"
            size={20}
            thickness={4}
            variant={percent != undefined ? "determinate" : "indeterminate"}
            value={percent}
          />
          <DownloadIcon />
        </span>
      </AppBarIconButton>
    );
  }

  const stale = available.kind === "activated";
  const title = stale ? t("staleVersion") : t("updateAvailable");
  // the accent color: the muted app bar color is nearly invisible on the dark bar
  const Icon = stale ? RefreshIcon : SyncIcon;

  return (
    <AppBarIconButton
      title={
        <>
          <b>{title}</b>
          <br />
          {stale ? t("staleVersionDescription") : t("updateAvailableDescription")}
        </>
      }
      aria-label={title}
      data-testid="update-indicator"
      data-update-kind={available.kind}
      onClick={available.update}
    >
      <Icon htmlColor={theme.palette.primary.main} />
    </AppBarIconButton>
  );
}
