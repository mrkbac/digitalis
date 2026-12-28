// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { ReactElement } from "react";

import Stack from "@digitalis/suite-base/components/Stack";
import { DIAGNOSTIC_SEVERITY } from "@digitalis/suite-base/players/UserScriptPlayer/constants";
import { Diagnostic } from "@digitalis/suite-base/players/UserScriptPlayer/types";
import { List, ListItem, ListItemIcon, ListItemText, Typography } from "@digitalis/suite-base/ui";
import { ErrorIcon, HelpIcon, InfoIcon, WarningIcon } from "@digitalis/theme/src/icons";

import classes from "./DiagnosticsSection.module.css";

const severityIcons = {
  Hint: <HelpIcon fontSize="small" />,
  Info: <InfoIcon fontSize="small" color="info" />,
  Warning: <WarningIcon fontSize="small" color="warning" />,
  Error: <ErrorIcon fontSize="small" color="error" />,
};

type Props = {
  diagnostics: readonly Diagnostic[];
};

const DiagnosticsSection = ({ diagnostics }: Props): ReactElement => {
  if (diagnostics.length === 0) {
    return (
      <Stack gap={0.5} padding={2}>
        <Typography variant="body2" color="textSecondary">
          No alerts to display.
        </Typography>
      </Stack>
    );
  }

  return (
    <List dense disablePadding>
      {diagnostics.map(({ severity, message, source, startColumn, startLineNumber }, i) => {
        const severityLabel =
          (
            Object.fromEntries(
              Object.entries(DIAGNOSTIC_SEVERITY).map(([key, value]) => [value, key]),
            ) as Record<string, keyof typeof DIAGNOSTIC_SEVERITY>
          )[severity] ?? "Error";

        const errorLoc =
          startLineNumber != undefined && startColumn != undefined
            ? `[${startLineNumber + 1},${startColumn + 1}]`
            : "";

        return (
          <ListItem key={`${message}_${i}`} className={classes.listItem}>
            <ListItemIcon className={classes.listItemIcon}>
              {severityIcons[severityLabel]}
            </ListItemIcon>
            <ListItemText
              className={classes.listItemText}
              primary={message}
              secondary={`${source} ${errorLoc}`}
              slotProps={{
                secondary: {
                  color: "textSecondary",
                },
              }}
            />
          </ListItem>
        );
      })}
    </List>
  );
};

export default DiagnosticsSection;
