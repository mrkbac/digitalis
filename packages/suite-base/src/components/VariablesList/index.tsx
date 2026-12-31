// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import type { VariableValue } from "@digitalis/suite";
import { renameVariableInOneOffPanels } from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import useGlobalVariables, {
  GlobalVariables,
} from "@digitalis/suite-base/hooks/useGlobalVariables";
import { Button, Typography } from "@digitalis/suite-base/ui";
import { closeToast, showToast } from "@digitalis/suite-base/ui/toast";

import { AddVariable } from "./AddVariable";
import Variable, { NameProblem } from "./Variable";
import classes from "./Variable.module.css";
import { isVariableName } from "./variableValue";

const selectLayoutId = (state: LayoutState) => state.selectedLayout?.id;

export default function VariablesList(): React.JSX.Element {
  const { t } = useTranslation("variablesList");
  const { globalVariables, setGlobalVariables, overwriteGlobalVariables } = useGlobalVariables();
  const { getCurrentLayoutState, renameGlobalVariable } = useCurrentLayoutActions();
  const layoutId = useCurrentLayoutSelector(selectLayoutId);
  const names = Object.keys(globalVariables);

  // A renamed row stays the same row, so that it keeps the focus
  const [rowIds] = useState(() => new Map<string, number>());
  for (const name of names) {
    if (!rowIds.has(name)) {
      rowIds.set(name, Math.max(0, ...rowIds.values()) + 1);
    }
  }

  const getVariables = useCallback(
    (): GlobalVariables => getCurrentLayoutState().selectedLayout?.data?.globalVariables ?? {},
    [getCurrentLayoutState],
  );

  const findNameProblem = useCallback(
    (name: string): NameProblem | undefined => {
      if (!isVariableName(name)) {
        return "invalidName";
      }
      return Object.hasOwn(getVariables(), name) ? "nameTaken" : undefined;
    },
    [getVariables],
  );

  const setVariable = useCallback(
    (name: string, value: VariableValue) => {
      setGlobalVariables({ [name]: value });
    },
    [setGlobalVariables],
  );

  const renameVariable = useCallback(
    (from: string, to: string) => {
      rowIds.set(to, rowIds.get(from)!);
      rowIds.delete(from);
      renameVariableInOneOffPanels({ from, to }, getVariables());
      renameGlobalVariable({ from, to });
    },
    [getVariables, renameGlobalVariable, rowIds],
  );

  const deleteVariable = useCallback(
    (name: string) => {
      const before = getVariables();
      const index = Object.keys(before).indexOf(name);
      setGlobalVariables({ [name]: undefined });

      const undo = () => {
        const current = getVariables();
        // Not into another layout, and not over a new variable of the same name
        if (
          getCurrentLayoutState().selectedLayout?.id === layoutId &&
          !Object.hasOwn(current, name)
        ) {
          overwriteGlobalVariables(
            Object.fromEntries(Object.entries(current).toSpliced(index, 0, [name, before[name]])),
          );
        }
      };
      showToast(t("deleted", { name }), {
        action: (key) => (
          <Button
            color="inherit"
            onClick={() => {
              closeToast(key);
              undo();
            }}
          >
            {t("undo")}
          </Button>
        ),
      });
    },
    [
      getCurrentLayoutState,
      getVariables,
      layoutId,
      overwriteGlobalVariables,
      setGlobalVariables,
      t,
    ],
  );

  return (
    <div className={classes.root}>
      <div role="list">
        {names.map((name) => (
          <Variable
            key={`${layoutId}:${rowIds.get(name)}`}
            name={name}
            value={globalVariables[name]}
            findNameProblem={findNameProblem}
            onChange={setVariable}
            onRename={renameVariable}
            onDelete={deleteVariable}
          />
        ))}
      </div>
      <AddVariable findNameProblem={findNameProblem} onAdd={setVariable} />
      <Typography component="p" variant="caption" color="textSecondary" className={classes.hint}>
        {names.length === 0 && `${t("empty")} `}
        {t("hint", { name: `$${names[0] ?? "name"}` })}
      </Typography>
    </div>
  );
}
