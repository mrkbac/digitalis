// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Group as PanelGroup,
  PanelImperativeHandle,
  Separator as PanelResizeHandle,
  Panel as ResizablePanel,
} from "react-resizable-panels";

import { useLatest } from "@digitalis/hooks";
import { SettingsTreeAction } from "@digitalis/suite";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import Panel from "@digitalis/suite-base/components/Panel";
import { usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  type LayoutID,
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import {
  UserScriptStore,
  useUserScriptState,
} from "@digitalis/suite-base/context/UserScriptStateContext";
import BottomBar from "@digitalis/suite-base/panels/UserScriptEditor/BottomBar";
import { usePanelSettingsTreeUpdate } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import { SaveConfig, UserScripts } from "@digitalis/suite-base/types/panels";
import { Button, CircularProgress, Divider, Link, Typography } from "@digitalis/suite-base/ui";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { useTheme } from "@digitalis/theme";
import { AddIcon } from "@digitalis/theme/src/icons";

import Config from "./Config";
import { NewScriptMenu } from "./NewScriptMenu";
import { ScriptToolbar } from "./ScriptToolbar";
import { USER_SCRIPTS_BUTTONS } from "./buttons";
import classes from "./index.module.css";
import { Script } from "./script";
import { buildSettingsTree, defaultConfig } from "./settings";

const Editor = React.lazy(
  async () => await import("@digitalis/suite-base/panels/UserScriptEditor/Editor"),
);

type Props = {
  config: Config;
  saveConfig: SaveConfig<Config>;
};

/** Before there is a script. */
function WelcomeScreen({ addNewScript }: { addNewScript: (code: string) => void }) {
  const title = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.newScript);
  const [anchorEl, setAnchorEl] = useState<HTMLElement>();
  return (
    <EmptyState className={classes.emptyState}>
      <div className={classes.welcome}>
        <Stack justifyContent="center" alignItems="center" gap={1} fullHeight>
          <Typography variant="inherit" gutterBottom>
            Welcome to User Scripts!
            <br />
            Get started by reading the{" "}
            <Link href="https://foxglove.dev/docs/studio/panels/user-scripts" target="_blank">
              docs
            </Link>
            , or just create a new script.
          </Typography>
          <Button
            color="inherit"
            variant="contained"
            onClick={(event) => {
              setAnchorEl(event.currentTarget);
            }}
            startIcon={<AddIcon />}
          >
            {title}
          </Button>
          <NewScriptMenu
            anchorEl={anchorEl}
            onClose={() => {
              setAnchorEl(undefined);
            }}
            addNewScript={addNewScript}
          />
        </Stack>
      </div>
    </EmptyState>
  );
}

const EMPTY_USER_NODES: UserScripts = Object.freeze({});

const selectUserScripts = (state: LayoutState) =>
  state.selectedLayout?.data?.userNodes ?? EMPTY_USER_NODES;

/** None while a layout loads, which has the data of the one before it. */
const selectLayoutId = ({ selectedLayout }: LayoutState) =>
  selectedLayout?.loading === true ? undefined : selectedLayout?.id;

const selectState = (store: UserScriptStore) => store.state;
const selectActions = (store: UserScriptStore) => store.actions;

/** The tabs below the code, without what they show. */
const BOTTOM_BAR_HEIGHT = 38;

function LayoutScriptEditor(props: Props & { layoutId: LayoutID | undefined }) {
  const { config, saveConfig, layoutId } = props;
  const theme = useTheme();
  const { autoFormatOnSave = false } = config;
  const updatePanelSettingsTree = usePanelSettingsTreeUpdate();

  const userScripts = useCurrentLayoutSelector(selectUserScripts);
  const { scriptStates: userScriptStates, rosLib, typesLib } = useUserScriptState(selectState);
  const { clearUserScriptLogs } = useUserScriptState(selectActions);

  const { setUserScripts, getCurrentLayoutState } = useCurrentLayoutActions();

  // A new panel has none selected, and another panel may have deleted the selected one
  const selectedNodeId =
    config.selectedNodeId != undefined && userScripts[config.selectedNodeId]
      ? config.selectedNodeId
      : Object.keys(userScripts)[0];
  const selectedScript = selectedNodeId != undefined ? userScripts[selectedNodeId] : undefined;
  const { diagnostics = [], logs = [] } =
    (selectedNodeId != undefined ? userScriptStates[selectedNodeId] : undefined) ?? {};
  /** The selected script as it is being edited, below the read-only files opened from it. */
  const [scriptBackStack, setScriptBackStack] = useState<Script[]>([]);
  const currentScript = scriptBackStack.at(-1);
  const editedScript = scriptBackStack.at(0);
  // While the selection changes, it is still the script that was selected before
  const storedScript = editedScript?.id != undefined ? userScripts[editedScript.id] : undefined;
  const isSaved = !storedScript || editedScript?.code === storedScript.sourceCode;

  const prefersDarkMode = theme.palette.mode === "dark";

  const actionHandler = useCallback(
    (action: SettingsTreeAction) => {
      if (action.action !== "update") {
        return;
      }

      const { input, value, path } = action.payload;
      if (input === "boolean" && path[1] === "autoFormatOnSave") {
        saveConfig({ autoFormatOnSave: value });
      }
    },
    [saveConfig],
  );

  useEffect(() => {
    updatePanelSettingsTree({
      actionHandler,
      nodes: buildSettingsTree(config),
    });
  }, [actionHandler, config, updatePanelSettingsTree]);

  const saveEdits = () => {
    if (selectLayoutId(getCurrentLayoutState()) !== layoutId) {
      return; // Another layout was opened, and a copy has scripts with the same ids
    }
    if (!isSaved && editedScript?.id != undefined) {
      setUserScripts({ [editedScript.id]: { ...storedScript, sourceCode: editedScript.code } });
    }
  };

  // Read here, as the effects of other panels can already change the layout again
  const isExternalEditRef = useLatest(
    getCurrentLayoutState().selectedLayout?.externalEdit === true,
  );
  const leaveScriptRef = useLatest(() => {
    if (editedScript?.id !== selectedNodeId) {
      saveEdits();
    }
  });
  useLayoutEffect(() => {
    // Undoing a change of the layout can select another script
    leaveScriptRef.current();
    if (selectedScript) {
      const script: Script = {
        id: selectedNodeId,
        filePath: selectedScript.name,
        code: selectedScript.sourceCode,
        savedCode: selectedScript.sourceCode,
        readOnly: false,
      };
      // Another panel can save the same script. That neither drops the edits made here nor closes a
      // library that is open over the script. Undoing or reverting the layout does drop them.
      const isExternalEdit = isExternalEditRef.current;
      setScriptBackStack(([old, ...libraries]) => {
        if (!old || old.id !== selectedNodeId) {
          return [script];
        }
        const isEdited = !isExternalEdit && old.code !== old.savedCode;
        return [isEdited ? { ...script, code: old.code } : script, ...libraries];
      });
    }
  }, [isExternalEditRef, leaveScriptRef, selectedNodeId, selectedScript]);

  const saveCode = (sourceCode: string) => {
    if (selectedNodeId != undefined && selectedScript) {
      setUserScripts({ [selectedNodeId]: { ...selectedScript, sourceCode } });
    }
  };

  const addNewScript = (sourceCode: string) => {
    saveEdits();
    const names = new Set(Object.values(userScripts).map(({ name }) => name));
    let number = 1;
    while (names.has(`Script ${number}`)) {
      number++;
    }
    const id = randomUUID();
    setUserScripts({ [id]: { sourceCode, name: `Script ${number}` } });
    saveConfig({ selectedNodeId: id });
  };

  const setScriptOverride = useCallback(
    (script: Script, maxDepth?: number) => {
      if (maxDepth != undefined && maxDepth > 0 && scriptBackStack.length >= maxDepth) {
        setScriptBackStack([...scriptBackStack.slice(0, maxDepth - 1), script]);
      } else {
        setScriptBackStack([...scriptBackStack, script]);
      }
    },
    [scriptBackStack],
  );

  const goBack = useCallback(() => {
    setScriptBackStack(scriptBackStack.slice(0, scriptBackStack.length - 1));
  }, [scriptBackStack]);

  const setScriptCode = useCallback(
    (code: string) => {
      // update code at top of backstack
      const backStack = [...scriptBackStack];
      if (backStack.length > 0) {
        const script = backStack.pop();
        if (script && !script.readOnly) {
          setScriptBackStack([...backStack, { ...script, code }]);
        }
      }
    },
    [scriptBackStack],
  );

  // The cleanup function below should only run when this component unmounts.
  // We're using a ref here so that the cleanup useLayoutEffect doesn't run whenever one of the
  // callback dependencies changes, only when the component unmounts and with the most up-to-date
  // callback.
  const saveOnLeaveRef = useRef(saveEdits);
  saveOnLeaveRef.current = () => {
    // A revert that also changes this panel's settings remounts it. It drops the edits like one that
    // leaves the panel mounted.
    const { selectedLayout } = getCurrentLayoutState();
    const isReplaced =
      selectedLayout?.externalEdit === true &&
      editedScript?.id != undefined &&
      selectedLayout.data?.userNodes?.[editedScript.id] !== storedScript;
    if (!isReplaced) {
      saveEdits();
    }
  };
  // A layout effect, as the effects of other panels can already change the layout again
  useLayoutEffect(() => {
    return () => {
      saveOnLeaveRef.current();
    };
  }, []);

  const saveRef = useRef<() => void>(undefined);
  const bottomBarRef = useRef<PanelImperativeHandle>(null);

  const [isBottomBarOpen, setIsBottomBarOpen] = useState(false);

  if (selectedNodeId == undefined) {
    return (
      <Stack fullHeight>
        <PanelToolbar />
        <Divider />
        <WelcomeScreen addNewScript={addNewScript} />
      </Stack>
    );
  }

  return (
    <Stack fullHeight>
      <PanelToolbar>
        <ScriptToolbar
          userScripts={userScripts}
          selectedScriptId={selectedNodeId}
          shownScript={currentScript}
          isSaved={isSaved}
          typesLib={typesLib}
          save={() => {
            clearUserScriptLogs(selectedNodeId);
            // The editor formats first, but may still be loading or show another file
            if (saveRef.current && currentScript?.readOnly === false) {
              saveRef.current();
            } else {
              saveEdits();
            }
          }}
          goBack={goBack}
          selectScript={(id) => {
            if (id === selectedNodeId) {
              setScriptBackStack(scriptBackStack.slice(0, 1));
              return;
            }
            saveEdits();
            saveConfig({ selectedNodeId: id });
          }}
          addNewScript={addNewScript}
          renameScript={(name) => {
            if (selectedScript) {
              setUserScripts({
                [selectedNodeId]: {
                  name,
                  sourceCode: editedScript?.code ?? selectedScript.sourceCode,
                },
              });
            }
          }}
          deleteScript={() => {
            setUserScripts({ [selectedNodeId]: undefined });
          }}
          openHelperFile={(script) => {
            setScriptOverride(script, 2);
          }}
        />
      </PanelToolbar>
      <Divider />
      <Stack
        flex="auto"
        overflow="hidden"
        style={{
          backgroundColor: theme.palette.background[prefersDarkMode ? "paper" : "default"],
        }}
      >
        <PanelGroup orientation="vertical">
          <ResizablePanel>
            <Suspense
              fallback={
                <Stack
                  direction="row"
                  flex="auto"
                  alignItems="center"
                  justifyContent="center"
                  fullHeight
                  fullWidth
                  style={{
                    backgroundColor:
                      theme.palette.background[prefersDarkMode ? "default" : "paper"],
                  }}
                >
                  <CircularProgress size={28} />
                </Stack>
              }
            >
              <Editor
                autoFormatOnSave={autoFormatOnSave}
                script={currentScript}
                setScriptCode={setScriptCode}
                setScriptOverride={setScriptOverride}
                rosLib={rosLib}
                typesLib={typesLib}
                save={saveCode}
                saveRef={saveRef}
              />
            </Suspense>
          </ResizablePanel>
          <PanelResizeHandle className={classes.resizeHandle} />
          <ResizablePanel
            collapsible
            collapsedSize={BOTTOM_BAR_HEIGHT}
            minSize={2 * BOTTOM_BAR_HEIGHT}
            defaultSize={BOTTOM_BAR_HEIGHT}
            groupResizeBehavior="preserve-pixel-size"
            panelRef={bottomBarRef}
            onResize={({ inPixels }) => {
              setIsBottomBarOpen(inPixels > BOTTOM_BAR_HEIGHT + 1);
            }}
          >
            <BottomBar
              diagnostics={diagnostics}
              logs={logs}
              scriptId={selectedNodeId}
              isOpen={isBottomBarOpen}
              onOpen={() => {
                const bar = bottomBarRef.current;
                if (bar) {
                  const { inPixels, asPercentage } = bar.getSize();
                  const height = (100 * inPixels) / asPercentage;
                  bar.resize(Math.max(0.35 * height, 2 * BOTTOM_BAR_HEIGHT));
                }
              }}
              onClose={() => {
                bottomBarRef.current?.collapse();
              }}
            />
          </ResizablePanel>
        </PanelGroup>
      </Stack>
    </Stack>
  );
}

/** Opening another layout can leave the panel mounted, but the edits belong to the old one. */
function UserScriptEditor(props: Props) {
  const layoutId = useCurrentLayoutSelector(selectLayoutId);
  return <LayoutScriptEditor key={layoutId} {...props} layoutId={layoutId} />;
}

export default Panel(
  Object.assign(UserScriptEditor, {
    panelType: "NodePlayground",
    defaultConfig,
  }),
);
