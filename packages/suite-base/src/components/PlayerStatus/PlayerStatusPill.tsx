// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useTranslation } from "react-i18next";

import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { ButtonBase, CircularProgress, Tooltip } from "@digitalis/suite-base/ui";
import { iconSize } from "@digitalis/theme";
import { ErrorIcon } from "@digitalis/theme/src/icons";

import classes from "./PlayerStatusPill.module.css";
import { PlayerStatusKind, usePlayerStatus } from "./usePlayerStatus";

const LABEL_KEYS = {
  connecting: "statusConnecting",
  opening: "statusOpening",
  loading: "statusLoading",
  reconnecting: "statusReconnecting",
  failed: "statusFailed",
  live: "statusLive",
  ready: "statusError",
} as const satisfies Partial<Record<PlayerStatusKind, string>>;

/** The data source's state in a word, next to its name in the app bar. Opens Alerts on click. */
export function PlayerStatusPill(): React.ReactNode {
  const { t } = useTranslation("appBar");
  const { kind, error } = usePlayerStatus();
  const { sidebarActions } = useWorkspaceActions();

  // A recording that is open and fine needs no badge.
  if (kind === "none" || (kind === "ready" && error == undefined)) {
    return undefined;
  }

  const busy = kind === "connecting" || kind === "opening" || kind === "loading";
  const label = t(LABEL_KEYS[kind]);
  return (
    <Tooltip title={error?.message ?? label}>
      <ButtonBase
        className={cx(
          classes.pill,
          kind === "reconnecting" && classes.warning,
          (kind === "failed" || ((kind === "ready" || kind === "live") && error != undefined)) &&
            classes.error,
        )}
        aria-label={label}
        data-testid="player-status-pill"
        onClick={() => {
          sidebarActions.left.setOpen(true);
          sidebarActions.left.selectItem("alerts");
        }}
      >
        {(busy || kind === "reconnecting") && <CircularProgress size={10} color="inherit" />}
        {(kind === "failed" || (kind === "ready" && error != undefined)) && (
          <ErrorIcon style={{ fontSize: iconSize.base }} />
        )}
        {kind === "live" && error == undefined && <span className={classes.liveDot} />}
        {kind === "live" && error != undefined && <ErrorIcon style={{ fontSize: iconSize.base }} />}
        <span className={classes.label}>{label}</span>
      </ButtonBase>
    </Tooltip>
  );
}
