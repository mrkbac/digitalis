// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useTranslation } from "react-i18next";

import Stack from "@digitalis/suite-base/components/Stack";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { Button, CircularProgress, Typography } from "@digitalis/suite-base/ui";
import { DisconnectedIcon, ErrorIcon } from "@digitalis/theme/src/icons";

import classes from "./PanelPlayerState.module.css";
import { usePlayerStatus, useRetrySource } from "./usePlayerStatus";

/**
 * Covers a panel's content while its data source is connecting, loading or broken, so panels
 * don't each show "topic not found" or a blank canvas for what is really a player state. Renders
 * nothing once data is flowing; from then on the panel's own empty states are accurate.
 */
export function PanelPlayerState(): React.ReactNode {
  const { t } = useTranslation("panelPlayerState");
  const status = usePlayerStatus();
  const retry = useRetrySource();
  const { dialogActions, sidebarActions } = useWorkspaceActions();
  // None where the page picks the data (embeds, the panel guide): nothing for the user to open.
  const canOpen = usePlayerSelection().availableSources.length > 0;

  const showDetails = () => {
    sidebarActions.left.setOpen(true);
    sidebarActions.left.selectItem("alerts");
  };

  let content: React.ReactNode;
  switch (status.kind) {
    case "none":
      content = (
        <>
          <Typography variant="body2" color="text.secondary">
            {t("noSource")}
          </Typography>
          {canOpen && (
            <Button
              size="small"
              variant="outlined"
              className={classes.extra}
              onClick={() => {
                dialogActions.dataSource.open("start");
              }}
            >
              {t("openSource")}
            </Button>
          )}
        </>
      );
      break;
    case "connecting":
    case "opening":
    case "loading":
      content = (
        <>
          <CircularProgress size={20} />
          <Typography variant="body2" color="text.secondary" className={classes.detail}>
            {t(status.kind)}
          </Typography>
        </>
      );
      break;
    case "reconnecting":
    case "failed":
      if (status.kind === "reconnecting" && status.hasData) {
        // Keep showing the last data; the app bar says it's reconnecting.
        return undefined;
      }
      content = (
        <>
          <span className={classes.tinyHidden}>
            {status.kind === "failed" ? (
              <ErrorIcon fontSize="small" className={classes.errorIcon} />
            ) : (
              <DisconnectedIcon fontSize="small" />
            )}
          </span>
          <Typography variant="body2">
            {t(status.kind === "failed" ? "failed" : "cannotConnect")}
          </Typography>
          {status.error != undefined && (
            <Typography
              variant="caption"
              color="text.secondary"
              className={cx(classes.detail, classes.extra)}
            >
              {status.error.message}
            </Typography>
          )}
          {status.kind === "reconnecting" && (
            <Typography variant="caption" color="text.secondary" className={classes.extra}>
              {t("retrying")}
            </Typography>
          )}
          <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="center">
            {retry != undefined && (
              <Button size="small" variant="contained" onClick={retry}>
                {t(status.kind === "failed" ? "retry" : "retryNow")}
              </Button>
            )}
            <Button size="small" variant="outlined" onClick={showDetails} className={classes.extra}>
              {t("details")}
            </Button>
          </Stack>
        </>
      );
      break;
    case "live":
    case "ready":
      return undefined;
  }

  return (
    <Stack
      className={classes.root}
      alignItems="center"
      justifyContent="center"
      gap={1}
      data-testid="panel-player-state"
    >
      {content}
    </Stack>
  );
}
