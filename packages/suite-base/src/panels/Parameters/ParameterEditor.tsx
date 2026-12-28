// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { ReactElement, useState } from "react";

import { ParameterValue } from "@digitalis/suite";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { InputBase, Switch, Tooltip } from "@digitalis/suite-base/ui";
import { findShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

import classes from "./ParameterEditor.module.css";
import { PARAMETERS_BUTTONS } from "./buttons";
import { PARAMETERS_SHORTCUT } from "./shortcuts";
import { formatValue, hexToBytes, parameterType } from "./utils";

type ParseResult = { value: ParameterValue } | { error: string };

function parserFor(value: ParameterValue): (text: string) => ParseResult {
  switch (parameterType(value)) {
    case "int":
    case "float":
      return (text) => {
        const num = Number(text.trim());
        return text.trim() === "" || Number.isNaN(num) ? { error: "Not a number" } : { value: num };
      };
    case "string":
      return (text) => ({ value: text });
    case "bytes":
      return (text) => {
        const bytes = hexToBytes(text);
        return bytes ? { value: bytes } : { error: "Expected hex bytes, e.g. 00 ff 1a" };
      };
    case "time":
      return (text) => {
        const date = new Date(text);
        return Number.isNaN(date.getTime()) ? { error: "Invalid date" } : { value: date };
      };
    default:
      // Lists, dicts and unset values are edited as JSON
      return (text) => {
        try {
          return { value: JSON.parse(text) as ParameterValue };
        } catch {
          return { error: "Invalid JSON" };
        }
      };
  }
}

function formatForEditing(value: ParameterValue): string {
  return value == undefined ? "null" : formatValue(value);
}

/**
 * Inline editor matching the value's type. Text editors keep a local draft while focused/dirty, so
 * incoming parameter updates don't clobber an in-progress edit. Enter submits, Shift+Enter inserts
 * a newline, Escape resets.
 */
export function ParameterEditor({
  name,
  value,
  onSubmit,
}: {
  name: string;
  value: ParameterValue;
  onSubmit: (name: string, value: ParameterValue) => void;
}): ReactElement {
  const [draft, setDraft] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  if (typeof value === "boolean") {
    return (
      <div className={classes.root}>
        <Switch
          size="small"
          checked={value}
          slotProps={{ input: { "aria-label": name } }}
          onChange={(_event, checked) => {
            onSubmit(name, checked);
          }}
        />
      </div>
    );
  }

  const text = draft ?? formatForEditing(value);
  const dirty = draft != undefined && draft !== formatForEditing(value);
  const multiline = parameterType(value) === "list" || parameterType(value) === "dict";

  const reset = () => {
    setDraft(undefined);
    setError(undefined);
  };
  const submit = () => {
    if (draft == undefined || !dirty) {
      reset();
      return;
    }
    const result = parserFor(value)(draft);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    onSubmit(name, result.value);
    reset();
  };

  return (
    <div className={classes.root}>
      <Tooltip title={error ?? ""} open={error != undefined} placement="bottom-start" arrow>
        <InputBase
          className={cx(classes.input, dirty && classes.dirty, error != undefined && classes.error)}
          value={text}
          multiline={multiline}
          maxRows={8}
          inputProps={{ "aria-label": name, spellCheck: false }}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(undefined);
          }}
          onKeyDown={(event) => {
            const shortcut = findShortcut(
              [PARAMETERS_SHORTCUT.submitValue, PARAMETERS_SHORTCUT.resetValue],
              event,
            );
            if (shortcut != undefined) {
              event.preventDefault();
              (shortcut === PARAMETERS_SHORTCUT.submitValue ? submit : reset)();
            }
          }}
          onBlur={() => {
            // Leaving an untouched field shouldn't pin the draft
            if (!dirty) {
              reset();
            }
          }}
        />
      </Tooltip>
      {dirty && (
        <>
          <PanelIconButton button={PARAMETERS_BUTTONS.submitValue} onClick={submit} />
          <PanelIconButton button={PARAMETERS_BUTTONS.resetValue} onClick={reset} />
        </>
      )}
    </div>
  );
}
