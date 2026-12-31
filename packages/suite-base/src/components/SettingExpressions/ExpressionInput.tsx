// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { Immutable, SettingsTreeField, VariableValue } from "@digitalis/suite";
import { Autocomplete } from "@digitalis/suite-base/components/Autocomplete/Autocomplete";
import { IAutocomplete } from "@digitalis/suite-base/components/Autocomplete/types";
import { HighlightChars } from "@digitalis/suite-base/components/HighlightChars";
import pathClasses from "@digitalis/suite-base/components/MessagePathSyntax/HighlightedMessagePath.module.css";
import { ColorSwatch } from "@digitalis/suite-base/components/SettingsTreeEditor/inputs/ColorSwatch";
import { isVariableName } from "@digitalis/suite-base/components/VariablesList/variableValue";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";
import { IconButton } from "@digitalis/suite-base/ui";
import { UnlinkIcon } from "@digitalis/theme/src/icons";

import classes from "./ExpressionInput.module.css";
import { evaluateExpression } from "./expression";
import { LinkableField } from "./linkable";

/** The variable being typed at the end of a formula, with or without its `$` */
const LAST_WORD = /(?:\$[\w-]*|(?<![\w$.-])[a-z_][\w-]*)$/i;

const NO_ITEMS: readonly string[] = [];

function shownValue(value: VariableValue): React.ReactNode {
  if (typeof value === "string") {
    return <ColorSwatch color={value} size="small" />;
  }
  return typeof value === "number" ? Number(value.toPrecision(6)) : undefined;
}

function renderExpression(text: string): React.ReactNode {
  return text.split(/(\$[\w-]+)/).map((part, i) =>
    part.startsWith("$") ? (
      <span key={i} className={pathClasses.variable}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** The input of a setting that follows variables: its formula, and the value that gives. */
export function ExpressionInput({
  field,
  text,
  isDraft,
  error,
  onChange,
  onCommit,
  onCancel,
  onUnlink,
}: {
  field: Immutable<LinkableField & Pick<SettingsTreeField, "label" | "disabled" | "readonly">>;
  text: string;
  /** `text` is being typed and not in use yet */
  isDraft: boolean;
  /** Why `text` gives no value */
  error: string | undefined;
  onChange: (text: string) => void;
  onCommit: (text: string) => void;
  onCancel: () => void;
  onUnlink: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("settingsEditor");
  const { globalVariables } = useGlobalVariables();
  const isColor = field.input === "rgb" || field.input === "rgba";

  const inputRef = useRef<IAutocomplete>(null);
  // It takes the place of the field that was typed into
  const startsTyping = useRef(isDraft);
  const start = useRef(text.length);
  useEffect(() => {
    if (startsTyping.current) {
      inputRef.current?.setSelectionRange(start.current, start.current);
    }
  }, []);

  const items = useMemo(
    () =>
      Object.keys(globalVariables)
        .filter((name) => {
          const result = evaluateExpression(`$${name}`, field, globalVariables);
          return isVariableName(name) && "value" in result;
        })
        .map((name) => `$${name}`),
    [field, globalVariables],
  );
  const renderItem = useCallback(
    (item: string, indices: ReadonlySet<number>) => (
      <span className={classes.item}>
        <HighlightChars str={item} indices={indices} />
        <span className={classes.itemValue}>{shownValue(globalVariables[item.slice(1)])}</span>
      </span>
    ),
    [globalVariables],
  );

  const word = LAST_WORD.exec(text)?.[0];
  const isWordNeeded = word == undefined ? text === "" : !items.includes(word);
  const suggestions = isWordNeeded ? items : NO_ITEMS;
  const result = isDraft ? evaluateExpression(text, field, globalVariables) : undefined;
  const value = result && "value" in result ? result.value : isDraft ? undefined : field.value;

  return (
    <div
      className={classes.root}
      data-testid="ExpressionInput"
      onKeyDownCapture={(event) => {
        // An empty list would still take the first Escape to close
        if (event.key === "Escape" && suggestions.length === 0) {
          event.stopPropagation();
          onCancel();
        }
      }}
      onKeyDown={(event) => {
        // The list takes Enter to pick from it and Escape to close
        if (event.defaultPrevented) {
          return;
        }
        if (event.key === "Enter") {
          onCommit(text);
        } else if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
      onBlur={(event) => {
        if (isDraft && !event.currentTarget.contains(event.relatedTarget)) {
          onCommit(text);
        }
      }}
    >
      <Autocomplete
        ref={inputRef}
        ariaLabel={field.label}
        className={classes.input}
        variant="filled"
        disabled={field.disabled}
        readOnly={field.readonly}
        value={text}
        items={suggestions}
        filterText={word ?? ""}
        hasError={error != undefined}
        errorText={error}
        renderItem={renderItem}
        renderValue={renderExpression}
        placeholder={isColor ? "$color = #ff8800" : "$size = 20"}
        onChange={(_event, typed) => {
          onChange(typed);
        }}
        onSelect={(item, autocomplete) => {
          const next = text.slice(0, text.length - (word?.length ?? 0)) + item;
          if (next === item) {
            onCommit(next);
          } else {
            onChange(next);
          }
          setTimeout(() => {
            autocomplete.setSelectionRange(next.length, next.length);
          }, 0);
        }}
      />
      {value != undefined && (
        <span className={classes.value} data-testid="ExpressionInput-value">
          {shownValue(value)}
        </span>
      )}
      {!isDraft && field.disabled !== true && field.readonly !== true && (
        <IconButton
          className={classes.unlink}
          size="small"
          title={t("unlinkVariable")}
          onClick={onUnlink}
        >
          <UnlinkIcon fontSize="small" />
        </IconButton>
      )}
    </div>
  );
}
