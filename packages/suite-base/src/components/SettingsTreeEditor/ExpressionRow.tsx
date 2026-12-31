// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Immutable } from "@digitalis/suite";
import { ExpressionInput } from "@digitalis/suite-base/components/SettingExpressions/ExpressionInput";
import { SettingExpressionsEditor } from "@digitalis/suite-base/components/SettingExpressions/SettingExpressionsContext";
import {
  evaluateExpression,
  parseFieldText,
} from "@digitalis/suite-base/components/SettingExpressions/expression";
import { LinkableField } from "@digitalis/suite-base/components/SettingExpressions/linkable";
import {
  EditorSettingsTreeAction,
  EditorSettingsTreeField,
  FieldEditorProps,
} from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";

import { FieldRow } from "./FieldRow";

/** A row whose value follows a formula with variables, or whose formula is being typed. */
export function ExpressionRow({
  field,
  expression,
  draft,
  onDraft,
  editor,
  ...props
}: FieldEditorProps & {
  field: Immutable<EditorSettingsTreeField & LinkableField>;
  expression: string | undefined;
  draft: string | undefined;
  onDraft: (draft: string | undefined) => void;
  editor: SettingExpressionsEditor;
}): React.JSX.Element {
  const { t } = useTranslation("settingsEditor");
  const { path, actionHandler } = props;
  const { globalVariables } = useGlobalVariables();
  const [problem, setProblem] = useState<string | undefined>();

  const commit = (text: string) => {
    if (/^\$?$/.test(text.trim())) {
      // Emptied: no link any more, the value stays
      if (expression != undefined) {
        editor.setExpression(path, undefined);
      }
      onDraft(undefined);
      return;
    }
    const parsed = parseFieldText(text, field, globalVariables);
    switch (parsed.kind) {
      case "error":
        setProblem(parsed.error);
        onDraft(text);
        return;
      case "create":
        editor.setExpression(path, parsed.expression, { [parsed.name]: parsed.value });
        break;
      case "link":
        editor.setExpression(path, parsed.expression);
        break;
      case "value":
        if (expression != undefined) {
          editor.setExpression(path, undefined);
        }
        actionHandler({
          action: "update",
          payload: { path, input: field.input, value: parsed.value },
        } as EditorSettingsTreeAction);
        break;
    }
    onDraft(undefined);
  };

  const parsedDraft =
    draft != undefined && problem == undefined
      ? parseFieldText(draft, field, globalVariables)
      : undefined;
  const result =
    draft == undefined && expression != undefined
      ? evaluateExpression(expression, field, globalVariables)
      : undefined;
  const error = problem ?? (result && "error" in result ? result.error : undefined);
  const hint =
    parsedDraft?.kind === "create"
      ? t(Object.hasOwn(globalVariables, parsedDraft.name) ? "setsVariable" : "createsVariable", {
          name: parsedDraft.name,
        })
      : draft === "" && Object.keys(globalVariables).length === 0
        ? t("noVariables")
        : undefined;

  return (
    <FieldRow
      {...props}
      field={{ ...field, error: error ?? field.error, caption: error ?? hint ?? field.caption }}
    >
      <ExpressionInput
        field={field}
        text={draft ?? expression ?? ""}
        isDraft={draft != undefined}
        error={error}
        onChange={(text) => {
          setProblem(undefined);
          onDraft(text);
        }}
        onCommit={commit}
        onCancel={() => {
          setProblem(undefined);
          onDraft(undefined);
        }}
        onUnlink={() => {
          editor.setExpression(path, undefined);
          onDraft(undefined);
        }}
      />
    </FieldRow>
  );
}
