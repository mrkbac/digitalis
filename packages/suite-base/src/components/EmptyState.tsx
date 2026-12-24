// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Typography } from "@mui/material";
import { ReactNode, useContext } from "react";
import { keyframes } from "tss-react";
import { makeStyles } from "tss-react/mui";

import PanelContext from "@digitalis/suite-base/components/PanelContext";
import Stack from "@digitalis/suite-base/components/Stack";
import PanelCatalogContext from "@digitalis/suite-base/context/PanelCatalogContext";
import { duration, iconSize } from "@digitalis/theme";

const fadeIn = keyframes({ from: { opacity: 0 } });

const useStyles = makeStyles()((theme) => ({
  root: {
    whiteSpace: "pre-line",
    // Waits a moment, so a state that passes at once (loading a small file) does not flash.
    animation: `${fadeIn} ${duration.slow}ms ease ${duration.quick}ms backwards`,

    code: {
      color: theme.palette.primary.main,
      background: "transparent",
      padding: 0,
    },
  },
  icon: {
    // Gives up its room first when the panel is low
    flex: "0 1 auto",
    minHeight: 0,
    paddingBottom: theme.spacing(1),
    fontSize: iconSize.hero,
    lineHeight: 0,
    color: theme.palette.text.disabled,
    "& svg": { height: "100%" },
  },
  text: { flexShrink: 0, maxWidth: "44ch", textWrap: "balance" },
  action: { flexShrink: 0, marginTop: theme.spacing(1.5) },
}));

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
  const { classes, cx } = useStyles();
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
      paddingX={1}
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
