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
import { USER_SCRIPTS_SHORTCUTS } from "@digitalis/suite-base/panels/UserScriptEditor/shortcuts";
import { Diagnostic, UserScriptLog } from "@digitalis/suite-base/players/UserScriptPlayer/types";
import { Badge, Button, Divider, Paper, Tab, Tabs } from "@digitalis/suite-base/ui";
import { shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";

import classes from "./index.module.css";

type Props = {
  diagnostics: readonly Diagnostic[];
  isSaved: boolean;
  logs: readonly UserScriptLog[];
  scriptId?: string;
  onChangeTab: () => void;
  save: () => void;
};

type BottomBarModes = "logs" | "diagnostics";

const selectUserScriptActions = (store: UserScriptStore) => store.actions;

const BottomBar = ({
  diagnostics,
  isSaved,
  logs,
  scriptId,
  onChangeTab,
  save,
}: Props): ReactElement => {
  const [bottomBarDisplay, setBottomBarDisplay] = useState<BottomBarModes>("diagnostics");

  const { clearUserScriptLogs } = useUserScriptState(selectUserScriptActions);

  const handleChange = (_event: React.SyntheticEvent, value: BottomBarModes) => {
    setBottomBarDisplay(value);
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
          value={bottomBarDisplay}
          onChange={handleChange}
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
            onClick={onChangeTab}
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
            onClick={onChangeTab}
          />
        </Tabs>
        <Stack direction="row" alignItems="center" gap={0.5} fullHeight>
          {bottomBarDisplay === "logs" && (
            <Button
              size="small"
              color="inherit"
              data-testid="np-logs-clear"
              disabled={logs.length === 0}
              onClick={() => {
                if (scriptId != undefined) {
                  clearUserScriptLogs(scriptId);
                }
              }}
            >
              Clear logs
            </Button>
          )}
          <Button
            size="small"
            color="primary"
            variant="contained"
            disabled={isSaved}
            title={shortcutLabel(USER_SCRIPTS_SHORTCUTS, "userScripts.save")}
            onClick={() => {
              if (scriptId != undefined) {
                save();
                clearUserScriptLogs(scriptId);
              }
            }}
          >
            {isSaved ? "Saved" : "Save"}
          </Button>
        </Stack>
      </Stack>
      <Divider />
      {bottomBarDisplay === "diagnostics" && <DiagnosticsSection diagnostics={diagnostics} />}
      {bottomBarDisplay === "logs" && <LogsSection logs={logs} />}
    </Paper>
  );
};

export default BottomBar;
