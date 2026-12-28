// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { NotificationSeverity } from "@digitalis/suite-base/util/sendNotification";
import { iconSize, useTheme } from "@digitalis/theme";
import { ErrorIcon, InfoIcon, WarningIcon } from "@digitalis/theme/src/icons";

import classes from "./AlertsList.module.css";

const SEVERITY_ICONS = {
  warn: { Icon: WarningIcon, color: "warning" },
  error: { Icon: ErrorIcon, color: "error" },
  info: { Icon: InfoIcon, color: "info" },
} as const;

export function AlertIcon({
  severity,
}: Readonly<{ severity: NotificationSeverity }>): React.JSX.Element {
  const { palette } = useTheme();
  // Alerts can come from extensions, so the severity is not guaranteed at runtime.
  const entry = SEVERITY_ICONS[severity] as
    | (typeof SEVERITY_ICONS)[NotificationSeverity]
    | undefined;
  if (entry == undefined) {
    return <></>;
  }
  const { Icon, color } = entry;
  return (
    <Icon
      style={{ fontSize: iconSize.base }}
      className={classes.icon}
      htmlColor={palette[color].main}
    />
  );
}
