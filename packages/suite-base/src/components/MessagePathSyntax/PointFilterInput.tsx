// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo, useState } from "react";

import { Autocomplete } from "@digitalis/suite-base/components/Autocomplete/Autocomplete";
import useGlobalVariables from "@digitalis/suite-base/hooks/useGlobalVariables";

import { HighlightedMessagePath } from "./HighlightedMessagePath";
import { renderModifierItem, setCursorOnceValueIs, typeOverClosingBrace } from "./MessagePathInput";
import classes from "./MessagePathInput.module.css";
import { parseComputedPointFields } from "./computedPointFields";
import { computedFieldTokens } from "./messagePathTokens";
import { parsePointFilter } from "./parsePointFilter";
import { computedFieldCompletions, pointFilterCompletions } from "./pointFilterCompletions";

const POSITION_FIELDS = ["x", "y", "z"];

/** An input for the filters of a message path alone, like `{intensity>10}{z<2}`, or for computed fields. */
export function PointFilterInput(props: {
  value: string;
  /** The fields a point has; empty while they are not known */
  fields: readonly string[];
  /** Where the points are from, which the value can name */
  topic?: string;
  /** The value is computed fields like `far = @norm` instead of filters */
  isComputed?: boolean;
  /** The frames there are transforms for */
  frames?: readonly string[];
  disabled?: boolean;
  readOnly?: boolean;
  onChange: (value: string) => void;
}): React.JSX.Element {
  const { value, fields, topic, isComputed = false, frames, disabled, readOnly, onChange } = props;
  const { globalVariables } = useGlobalVariables();
  const [cursor, setCursor] = useState(value.length);

  const variables = useMemo(() => Object.keys(globalVariables), [globalVariables]);
  const { items, start, end, isFunctions } = useMemo(
    () =>
      (isComputed ? computedFieldCompletions : pointFilterCompletions)(
        value,
        Math.min(cursor, value.length),
        fields.length > 0 ? fields : POSITION_FIELDS,
        variables,
        frames,
      ),
    [value, cursor, fields, isComputed, variables, frames],
  );
  const problem = useMemo(() => {
    const known = fields.length > 0 ? fields : undefined;
    return isComputed
      ? parseComputedPointFields(value, known, topic).problem
      : parsePointFilter(value, known, topic).problem;
  }, [value, fields, topic, isComputed]);
  const unknownVariable = useMemo(
    () => [...value.matchAll(/\$([\w-]+)/g)].find(([, name]) => !variables.includes(name!))?.[0],
    [value, variables],
  );

  const onInput = useCallback(
    (event: React.SyntheticEvent, typed: string) => {
      const input = event.target as HTMLInputElement;
      const position = input.selectionEnd ?? typed.length;
      let text = typed;
      let at = position;
      if (isComputed) {
        // Written without braces
      } else if (value === "" && typed !== "" && !typed.startsWith("{")) {
        // Filters are in braces; typing `z<2` is enough
        text = `{${typed}}`;
        at = position + 1;
      } else if ((event.nativeEvent as Partial<InputEvent>).data === "{") {
        text = `${typed.slice(0, position)}}${typed.slice(position)}`;
      } else if (typed === "{}" && value.length > 2) {
        text = "";
        at = 0;
      }
      setCursor(at);
      if (text !== typed) {
        setCursorOnceValueIs(input, text, at);
      }
      onChange(text);
    },
    [onChange, value, isComputed],
  );

  const renderValue = useCallback(
    (text: string) => (
      <HighlightedMessagePath
        path={text}
        tokensOf={isComputed ? computedFieldTokens : undefined}
        problem={problem && (problem.loc ?? { start: 0, end: text.length })}
      />
    ),
    [problem, isComputed],
  );

  return (
    // Selection events of the input: completion follows the cursor, also when it moves by a click
    <div
      className={classes.cursorTracker}
      onSelect={(event) => {
        setCursor((event.target as HTMLInputElement).selectionEnd ?? value.length);
      }}
    >
      <Autocomplete
        className={classes.root}
        variant="filled"
        disabled={disabled}
        readOnly={readOnly}
        value={value}
        items={items}
        filterText={value.slice(start, end)}
        renderItem={isFunctions === true ? renderModifierItem : undefined}
        renderValue={renderValue}
        placeholder={isComputed ? "distance = @norm" : "{z<2}"}
        onBeforeInput={typeOverClosingBrace}
        onChange={onInput}
        onSelect={(item, autocomplete) => {
          const text = value.slice(0, start) + item + value.slice(end);
          // An example is there to be changed: its number is selected
          const number = value === "" ? /\d+(?=\}$)/.exec(item) : undefined;
          const [from, to] = number
            ? [number.index, number.index + number[0].length]
            : [start + item.length, start + item.length];
          setCursor(to);
          onChange(text);
          setTimeout(() => {
            autocomplete.setSelectionRange(from, to);
          }, 0);
        }}
        hasError={problem != undefined}
        errorText={problem?.message}
        warningText={
          unknownVariable != undefined ? `Variable ${unknownVariable} is not set` : undefined
        }
      />
    </div>
  );
}
