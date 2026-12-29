// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { SyntheticEvent, useCallback, useState } from "react";

import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import Stack from "@digitalis/suite-base/components/Stack";
import { Script } from "@digitalis/suite-base/panels/UserScriptEditor/script";
import { getUserScriptProjectConfig } from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/typescript/projectConfig";
import { UserScript, UserScripts } from "@digitalis/suite-base/types/panels";
import { Divider, Paper, Tab, Tabs } from "@digitalis/suite-base/ui";

import { USER_SCRIPTS_BUTTONS } from "../buttons";
import { GENERATED_TYPES_PATH } from "../generatedTypesPath";
import { ScriptsList } from "./ScriptsList";
import { Templates } from "./Templates";
import { Utilities } from "./Utilities";
import classes from "./index.module.css";

const { utilityFiles } = getUserScriptProjectConfig();

type TabOption =
  | false // false means no tab is selected
  | "nodes"
  | "utils"
  | "templates";

type SidebarProps = {
  addNewScript: (sourceCode?: string) => void;
  selectScript: (scriptId: string) => void;
  deleteScript: (scriptId: string) => void;
  setScriptOverride: (script: Script, maxDepth?: number) => void;
  setUserScripts: (scripts: Partial<UserScripts>) => void;
  userScripts: UserScripts;
  selectedScriptId?: string;
  selectedScript?: UserScript;
  script?: Script;
  /** The types of the opened data source, as a module. */
  typesLib: string;
};

export function Sidebar({
  userScripts,
  selectScript,
  deleteScript,
  selectedScriptId,
  selectedScript,
  setScriptOverride,
  setUserScripts,
  script,
  typesLib,
  addNewScript: addNewNode,
}: SidebarProps): React.JSX.Element {
  const scriptsTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.scripts);
  const utilitiesTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.utilities);
  const templatesTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.templates);
  const [activeTab, setActiveTab] = useState<TabOption>(false);

  const gotoUtils = useCallback(
    (filePath: string) => {
      const code =
        filePath === GENERATED_TYPES_PATH
          ? typesLib
          : utilityFiles.find((file) => file.filePath === filePath)?.sourceCode;
      if (code != undefined) {
        setScriptOverride({ filePath, code, readOnly: true }, 2);
      }
    },
    [setScriptOverride, typesLib],
  );

  const handleClose = () => {
    setActiveTab(false);
  };

  const tabs = [
    {
      value: "nodes",
      button: USER_SCRIPTS_BUTTONS.scripts,
      title: `${scriptsTitle} (${Object.keys(userScripts).length})`,
      testId: "node-explorer",
    },
    {
      value: "utils",
      button: USER_SCRIPTS_BUTTONS.utilities,
      title: utilitiesTitle,
      testId: "utils-explorer",
    },
    {
      value: "templates",
      button: USER_SCRIPTS_BUTTONS.templates,
      title: templatesTitle,
      testId: "templates-explorer",
    },
  ] as const;

  return (
    <Paper elevation={0}>
      <Stack direction="row" fullHeight>
        <Tabs
          className={classes.tabs}
          orientation="vertical"
          value={activeTab}
          onChange={(_event: SyntheticEvent, newValue: TabOption) => {
            setActiveTab(newValue);
          }}
        >
          {tabs.map((tab) => (
            <Tab
              key={tab.value}
              value={tab.value}
              title={tab.title}
              icon={<tab.button.icon />}
              data-testid={tab.testId}
              // Clicking the open tab closes it (Tabs only reports changes)
              onClick={activeTab === tab.value ? handleClose : undefined}
            />
          ))}
        </Tabs>
        {activeTab !== false && (
          <>
            <Divider flexItem orientation="vertical" />
            <div className={classes.explorerWrapper}>
              {activeTab === "nodes" && (
                <ScriptsList
                  scripts={userScripts}
                  selectScript={selectScript}
                  deleteScript={deleteScript}
                  addNewScript={addNewNode}
                  onClose={handleClose}
                  selectedScriptId={selectedScriptId}
                  selectedScript={selectedScript}
                  setUserScripts={setUserScripts}
                />
              )}
              {activeTab === "utils" && (
                <Utilities onClose={handleClose} gotoUtils={gotoUtils} script={script} />
              )}
              {activeTab === "templates" && (
                <Templates onClose={handleClose} addNewNode={addNewNode} />
              )}
            </div>
          </>
        )}
        <Divider flexItem orientation="vertical" />
      </Stack>
    </Paper>
  );
}
