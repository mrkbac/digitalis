// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { ReactNode, useContext } from "react";

import PanelContext from "@digitalis/suite-base/components/PanelContext";
import Stack from "@digitalis/suite-base/components/Stack";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import { Typography } from "@digitalis/suite-base/ui";

import classes from "./EmptyState.module.css";

/**
 * What a view shows while it has nothing to show: one sentence, at most one action, and in a panel
 * the panel's icon.
 */
export default function EmptyState({
  children,
  icon,
  action,
  className,
}: {
  children: ReactNode;
  /** For a panel in its own React root, which does not know its icon. */
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}): React.JSX.Element {
  const panelType = useContext(PanelContext)?.type;
  const PanelIcon = useContext(PanelCatalogContext)?.getPanelByType(panelType ?? "")?.icon;
  const shownIcon = icon ?? (PanelIcon && <PanelIcon fontSize="inherit" />);

  return (
    <Stack
      className={cx(classes.root, className)}
      flex="auto"
      alignItems="center"
      justifyContent="center"
      fullHeight
    >
      {shownIcon != undefined && <div className={classes.icon}>{shownIcon}</div>}
      <Typography
        component="div"
        variant="body2"
        align="center"
        color="textSecondary"
        className={classes.text}
      >
        {children}
      </Typography>
      {action != undefined && action !== false && <div className={classes.action}>{action}</div>}
    </Stack>
  );
}
