// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { memo, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import type { VariableValue } from "@digitalis/suite";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import JsonInput from "@digitalis/suite-base/components/JsonInput";
import {
  Divider,
  IconButton,
  InputBase,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Tooltip,
} from "@digitalis/suite-base/ui";
import clipboard from "@digitalis/suite-base/util/clipboard";
import {
  CopyIcon,
  DataObjectIcon,
  DeleteIcon,
  ErrorIcon,
  MoreIcon,
} from "@digitalis/theme/src/icons";

import classes from "./Variable.module.css";
import { VariableEditor } from "./VariableEditor";

export type NameProblem = "nameTaken" | "invalidName";

type Props = {
  name: string;
  value: VariableValue;
  /** Why the variable can't get this name, if it can't. */
  findNameProblem: (name: string) => NameProblem | undefined;
  onChange: (name: string, value: VariableValue) => void;
  onRename: (from: string, to: string) => void;
  onDelete: (name: string) => void;
};

function copy(text: string) {
  clipboard.copy(text).catch((error: unknown) => {
    console.warn(error);
  });
}

function Variable(props: Props): React.JSX.Element {
  const { name, value, findNameProblem, onChange, onRename, onDelete } = props;
  const { t } = useTranslation("variablesList");

  const [editedName, setEditedName] = useState<string | undefined>();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | undefined>();
  const [isJsonOpen, setIsJsonOpen] = useState(false);

  const isRenamed = editedName != undefined && editedName !== "" && editedName !== name;
  const problem = isRenamed ? findNameProblem(editedName) : undefined;

  const changeValue = useCallback(
    (next: unknown) => {
      onChange(name, next as VariableValue);
    },
    [name, onChange],
  );
  const toggleJson = useCallback(() => {
    setIsJsonOpen((isOpen) => !isOpen);
  }, []);

  const menuItem = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
  ): React.JSX.Element => (
    <MenuItem
      onClick={() => {
        setMenuAnchor(undefined);
        onClick();
      }}
    >
      <ListItemIcon>{icon}</ListItemIcon>
      <ListItemText>{label}</ListItemText>
    </MenuItem>
  );

  return (
    <div role="listitem" data-testid="variable-row">
      <div className={classes.row}>
        <InputBase
          size="small"
          className={classes.name}
          error={problem != undefined}
          value={editedName ?? name}
          title={name}
          slotProps={{
            input: {
              "aria-label": t("name", { name }),
              "data-testid": `global-variable-key-input-${name}`,
              spellCheck: false,
              autoCapitalize: "off",
            },
          }}
          onChange={(event) => {
            setEditedName(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              (event.target as HTMLElement).blur();
            } else if (event.key === "Escape") {
              setEditedName(undefined);
            }
          }}
          onBlur={() => {
            if (isRenamed && problem == undefined) {
              onRename(name, editedName);
            }
            setEditedName(undefined);
          }}
          endAdornment={
            problem != undefined && (
              <Tooltip arrow title={t(problem)}>
                <ErrorIcon fontSize="small" color="error" />
              </Tooltip>
            )
          }
        />
        <div className={classes.value}>
          <VariableEditor
            label={name}
            value={value}
            onChange={changeValue}
            isJsonOpen={isJsonOpen}
            onToggleJson={toggleJson}
          />
        </div>
        <Tooltip title={t("more")}>
          <IconButton
            size="small"
            className={classes.more}
            aria-label={t("more")}
            aria-haspopup="menu"
            aria-expanded={menuAnchor != undefined}
            data-testid="variable-action-button"
            onClick={(event) => {
              setMenuAnchor(event.currentTarget);
            }}
          >
            <MoreIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Menu
          anchorEl={menuAnchor}
          open={menuAnchor != undefined}
          onClose={() => {
            setMenuAnchor(undefined);
          }}
        >
          {menuItem(t("copyValue"), <CopyIcon fontSize="small" />, () => {
            copy(typeof value === "string" ? value : (JSON.stringify(value, undefined, 2) ?? ""));
          })}
          {menuItem(t("copyName"), <CopyIcon fontSize="small" />, () => {
            copy(`$${name}`);
          })}
          {menuItem(
            isJsonOpen ? t("closeJson") : t("editJson"),
            <DataObjectIcon fontSize="small" />,
            toggleJson,
          )}
          <Divider />
          {menuItem(t("delete"), <DeleteIcon fontSize="small" />, () => {
            onDelete(name);
          })}
        </Menu>
      </div>
      {isJsonOpen && (
        <div className={classes.json}>
          <JsonInput
            dataTestId="global-variable-value-input"
            value={value}
            onChange={changeValue}
          />
        </div>
      )}
    </div>
  );
}

export default memo(Variable);
