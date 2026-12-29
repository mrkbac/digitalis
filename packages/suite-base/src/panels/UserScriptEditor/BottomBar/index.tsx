// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.
//

import { ReactElement, useState } from "react";

import Stack from "@digitalis/suite-base/components/Stack";
import {
  UserScriptStore,
  useUserScriptState,
} from "@digitalis/suite-base/context/UserScriptStateContext";
import DiagnosticsSection from "@digitalis/suite-base/panels/UserScriptEditor/BottomBar/DiagnosticsSection";
import LogsSection from "@digitalis/suite-base/panels/UserScriptEditor/BottomBar/LogsSection";
import { Diagnostic, UserScriptLog } from "@digitalis/suite-base/players/UserScriptPlayer/types";
import { Badge, Button, Divider, Paper, Tab, Tabs } from "@digitalis/suite-base/ui";

import classes from "./index.module.css";

type Props = {
  diagnostics: readonly Diagnostic[];
  logs: readonly UserScriptLog[];
  scriptId: string;
  /** Else only the tabs show, none of them selected. */
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
};

type BottomBarModes = "logs" | "diagnostics";

const selectUserScriptActions = (store: UserScriptStore) => store.actions;

const BottomBar = ({
  diagnostics,
  logs,
  scriptId,
  isOpen,
  onOpen,
  onClose,
}: Props): ReactElement => {
  const [bottomBarDisplay, setBottomBarDisplay] = useState<BottomBarModes>("diagnostics");

  const { clearUserScriptLogs } = useUserScriptState(selectUserScriptActions);

  const handleClick = (value: BottomBarModes) => {
    setBottomBarDisplay(value);
    if (!isOpen) {
      onOpen();
    } else if (value === bottomBarDisplay) {
      onClose();
    }
  };

  return (
    <Paper elevation={0} className={classes.root}>
      <Divider />
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        gap={1}
        paddingRight={1}
      >
        <Tabs
          className={classes.tabs}
          textColor="inherit"
          value={isOpen ? bottomBarDisplay : false}
        >
          <Tab
            label={
              <Badge
                color="error"
                badgeContent={diagnostics.length}
                invisible={diagnostics.length === 0}
                className={classes.badge}
              >
                Alerts
              </Badge>
            }
            value="diagnostics"
            data-testid="np-errors"
            onClick={() => {
              handleClick("diagnostics");
            }}
          />
          <Tab
            label={
              <Badge
                color="error"
                className={classes.badge}
                badgeContent={logs.length}
                invisible={logs.length === 0}
              >
                Logs
              </Badge>
            }
            value="logs"
            data-testid="np-logs"
            onClick={() => {
              handleClick("logs");
            }}
          />
        </Tabs>
        {isOpen && bottomBarDisplay === "logs" && (
          <Button
            size="small"
            color="inherit"
            data-testid="np-logs-clear"
            disabled={logs.length === 0}
            onClick={() => {
              clearUserScriptLogs(scriptId);
            }}
          >
            Clear logs
          </Button>
        )}
      </Stack>
      <Divider />
      {isOpen && bottomBarDisplay === "diagnostics" && (
        <DiagnosticsSection diagnostics={diagnostics} />
      )}
      {isOpen && bottomBarDisplay === "logs" && <LogsSection logs={logs} />}
    </Paper>
  );
};

export default BottomBar;
