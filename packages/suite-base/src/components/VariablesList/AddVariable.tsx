// SPDX-License-Identifier: MPL-2.0

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { VariableValue } from "@digitalis/suite";
import { IconButton, InputBase, TextField, Tooltip } from "@digitalis/suite-base/ui";
import { AddIcon, ErrorIcon } from "@digitalis/theme/src/icons";

import type { NameProblem } from "./Variable";
import classes from "./Variable.module.css";
import { parseVariableValue } from "./variableValue";

/** The last row of the list: a name and a value make a new variable. */
export function AddVariable({
  findNameProblem,
  onAdd,
}: {
  findNameProblem: (name: string) => NameProblem | undefined;
  onAdd: (name: string, value: VariableValue) => void;
}): React.JSX.Element {
  const { t } = useTranslation("variablesList");
  const [typedName, setTypedName] = useState("");
  const [value, setValue] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);

  // People know variables as $name
  const name = typedName.trim().replace(/^\$/, "");
  const problem = name !== "" ? findNameProblem(name) : undefined;

  return (
    <form
      className={classes.row}
      onSubmit={(event) => {
        event.preventDefault();
        if (name !== "" && problem == undefined) {
          onAdd(name, value.trim() === "" ? 0 : parseVariableValue(value));
          setTypedName("");
          setValue("");
        }
        nameRef.current?.focus();
      }}
    >
      <InputBase
        size="small"
        className={classes.name}
        error={problem != undefined}
        placeholder={t("newName")}
        value={typedName}
        inputRef={nameRef}
        slotProps={{
          input: {
            "aria-label": t("newName"),
            enterKeyHint: "done",
            spellCheck: false,
            autoCapitalize: "off",
          },
        }}
        onChange={(event) => {
          setTypedName(event.target.value);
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
        <TextField
          fullWidth
          size="small"
          variant="filled"
          placeholder="0"
          value={value}
          spellCheck={false}
          slotProps={{
            htmlInput: { "aria-label": t("newValue"), enterKeyHint: "done", autoCapitalize: "off" },
          }}
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
      </div>
      <Tooltip title={t("add")}>
        <IconButton
          type="submit"
          size="small"
          aria-label={t("add")}
          data-testid="add-variable-button"
        >
          <AddIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </form>
  );
}
