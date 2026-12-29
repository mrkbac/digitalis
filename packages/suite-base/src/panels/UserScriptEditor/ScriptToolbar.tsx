// SPDX-License-Identifier: MPL-2.0

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { PanelIconButton, usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { getUserScriptProjectConfig } from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/typescript/projectConfig";
import { UserScripts } from "@digitalis/suite-base/types/panels";
import { Button, ButtonBase, Divider, InputBase, MenuItem } from "@digitalis/suite-base/ui";
import { findShortcut, shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { CheckIcon, ExpandMoreIcon } from "@digitalis/theme/src/icons";

import { NewScriptMenu } from "./NewScriptMenu";
import classes from "./ScriptToolbar.module.css";
import { USER_SCRIPTS_BUTTONS } from "./buttons";
import { GENERATED_TYPES_PATH } from "./generatedTypesPath";
import { Script } from "./script";
import { USER_SCRIPTS_SHORTCUTS } from "./shortcuts";

const { utilityFiles } = getUserScriptProjectConfig();

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

type ScriptToolbarProps = {
  userScripts: UserScripts;
  selectedScriptId: string;
  /** What the editor shows: the selected script, or a read-only file opened from it. */
  shownScript: Script | undefined;
  isSaved: boolean;
  /** The types of the opened data source, as a module. */
  typesLib: string;
  save: () => void;
  goBack: () => void;
  selectScript: (id: string) => void;
  addNewScript: (sourceCode: string) => void;
  renameScript: (name: string) => void;
  deleteScript: () => void;
  openHelperFile: (script: Script) => void;
};

/** Everything about the scripts that isn't their code, in the panel's toolbar. */
export function ScriptToolbar({
  userScripts,
  selectedScriptId,
  shownScript,
  isSaved,
  typesLib,
  save,
  goBack,
  selectScript,
  addNewScript,
  renameScript,
  deleteScript,
  openHelperFile,
}: ScriptToolbarProps): React.JSX.Element {
  const { t } = useTranslation("scriptEditor");
  const [openMenu, setOpenMenu] = useState<"scripts" | "helperFiles">();
  const [newScriptAnchor, setNewScriptAnchor] = useState<HTMLElement>();
  const [renamedScriptId, setRenamedScriptId] = useState<string>();
  const isRenaming = renamedScriptId === selectedScriptId;
  if (renamedScriptId != undefined && !isRenaming) {
    // Another script was opened
    setRenamedScriptId(undefined);
  }
  const [confirm, confirmModal] = useConfirm();
  const scriptButtonRef = useRef<HTMLButtonElement>(null);

  // The button that takes the place of the name's field also takes its focus
  const isFocusReturned = useRef(false);
  useLayoutEffect(() => {
    if (!isRenaming && isFocusReturned.current) {
      isFocusReturned.current = false;
      scriptButtonRef.current?.focus();
    }
  }, [isRenaming]);

  const scriptsTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.scripts);
  const renameTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.rename);
  const deleteTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.delete);
  const helperFilesTitle = usePanelButtonTitle(USER_SCRIPTS_BUTTONS.helperFiles);

  const isReadOnly = shownScript?.readOnly === true;
  const scriptName = userScripts[selectedScriptId]?.name ?? "";
  const shownName = isReadOnly ? fileName(shownScript.filePath) : scriptName;

  const closeMenu = () => {
    setOpenMenu(undefined);
  };

  const askToDelete = async () => {
    const answer = await confirm({
      title: t("deleteTitle", { name: scriptName }),
      prompt: t("deletePrompt"),
      ok: deleteTitle,
      variant: "danger",
    });
    if (answer === "ok") {
      deleteScript();
    }
  };

  return (
    <div className={classes.root}>
      {confirmModal}
      {isReadOnly && <PanelIconButton button={USER_SCRIPTS_BUTTONS.goBack} onClick={goBack} />}
      {isRenaming ? (
        <RenameField
          name={scriptName}
          onRename={renameScript}
          onFinishWithKey={() => {
            isFocusReturned.current = true;
          }}
          onClose={() => {
            setRenamedScriptId(undefined);
          }}
        />
      ) : (
        <ButtonBase
          ref={scriptButtonRef}
          className={classes.script}
          title={scriptsTitle}
          aria-label={`${scriptsTitle}: ${shownName}`}
          aria-haspopup="menu"
          aria-expanded={openMenu != undefined}
          data-testid="script-menu-button"
          onClick={() => {
            setOpenMenu("scripts");
          }}
        >
          <span className={classes.name}>{shownName}</span>
          {isReadOnly && <span className={classes.readOnly}>{t("readOnly")}</span>}
          <ExpandMoreIcon />
        </ButtonBase>
      )}
      <PanelIconButton
        button={USER_SCRIPTS_BUTTONS.newScript}
        onClick={(event) => {
          setNewScriptAnchor(event.currentTarget);
        }}
      />
      <Button
        className={classes.save}
        size="small"
        color="primary"
        variant="contained"
        disabled={isSaved}
        title={shortcutLabel(USER_SCRIPTS_SHORTCUTS, "userScripts.save")}
        // The keyboard of a phone would close if the code lost the focus
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={save}
      >
        {isSaved ? t("saved") : t("save")}
      </Button>

      <Menu
        open={openMenu === "scripts"}
        anchorEl={scriptButtonRef.current}
        onClose={closeMenu}
        className={classes.menu}
        slotProps={{ list: { dense: true } }}
      >
        {Object.entries(userScripts).map(([id, script]) => (
          <MenuItem
            key={id}
            className={classes.item}
            aria-current={id === selectedScriptId ? "true" : undefined}
            onClick={() => {
              closeMenu();
              selectScript(id);
            }}
          >
            <CheckIcon className={id === selectedScriptId ? undefined : classes.unchecked} />
            <span className={classes.itemName}>{script.name}</span>
          </MenuItem>
        ))}
        <Divider />
        {!isReadOnly && [
          <MenuItem
            key="rename"
            className={classes.item}
            onClick={() => {
              closeMenu();
              setRenamedScriptId(selectedScriptId);
            }}
          >
            <USER_SCRIPTS_BUTTONS.rename.icon />
            {renameTitle}
          </MenuItem>,
          <MenuItem
            key="delete"
            className={classes.item}
            onClick={() => {
              closeMenu();
              void askToDelete();
            }}
          >
            <USER_SCRIPTS_BUTTONS.delete.icon />
            {deleteTitle}
          </MenuItem>,
        ]}
        <MenuItem
          className={classes.item}
          onClick={() => {
            setOpenMenu("helperFiles");
          }}
        >
          <USER_SCRIPTS_BUTTONS.helperFiles.icon />
          {helperFilesTitle}
        </MenuItem>
      </Menu>
      <Menu
        open={openMenu === "helperFiles"}
        anchorEl={scriptButtonRef.current}
        onClose={closeMenu}
        className={classes.menu}
        slotProps={{ list: { dense: true } }}
      >
        <div className={classes.hint}>
          {t("helperFilesHint")}
          <br />
          <code>{'import { … } from "./pointClouds";'}</code>
        </div>
        {[
          ...utilityFiles.map(({ filePath, sourceCode }) => ({ filePath, code: sourceCode })),
          { filePath: GENERATED_TYPES_PATH, code: typesLib },
        ].map(({ filePath, code }) => (
          <MenuItem
            key={filePath}
            className={classes.item}
            onClick={() => {
              closeMenu();
              openHelperFile({ filePath, code, readOnly: true });
            }}
          >
            {fileName(filePath)}
          </MenuItem>
        ))}
      </Menu>
      <NewScriptMenu
        anchorEl={newScriptAnchor}
        onClose={() => {
          setNewScriptAnchor(undefined);
        }}
        addNewScript={addNewScript}
      />
    </div>
  );
}

function RenameField({
  name,
  onRename,
  onFinishWithKey,
  onClose,
}: {
  name: string;
  onRename: (name: string) => void;
  /** Before it closes; else the focus went elsewhere. */
  onFinishWithKey: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("scriptEditor");
  const [value, setValue] = useState(name);
  const finish = () => {
    onClose();
    const newName = value.trim();
    if (newName !== "" && newName !== name) {
      onRename(newName);
    }
  };
  return (
    <InputBase
      className={classes.rename}
      autoFocus
      value={value}
      inputProps={{ "aria-label": t("scriptName"), enterKeyHint: "done" }}
      onChange={(event) => {
        setValue(event.target.value);
      }}
      onFocus={(event) => {
        event.target.select();
      }}
      onBlur={finish}
      onKeyDown={(event) => {
        const shortcut = findShortcut(USER_SCRIPTS_SHORTCUTS, event);
        if (shortcut?.id === "userScripts.cancelRename") {
          onFinishWithKey();
          onClose();
        } else if (shortcut?.id === "userScripts.rename") {
          // It would press the button that gets the focus
          event.preventDefault();
          onFinishWithKey();
          finish();
        }
      }}
    />
  );
}
