// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { VariableValue } from "@digitalis/suite";
import {
  ColorPickerInput,
  NumberInput,
} from "@digitalis/suite-base/components/SettingsTreeEditor/inputs";
import { TextField, ToggleButton, ToggleButtonGroup } from "@digitalis/suite-base/ui";

import classes from "./Variable.module.css";
import {
  countDecimals,
  isHexColor,
  previewValue,
  scrubFor,
  usefulDecimals,
  valueKind,
} from "./variableValue";

type EditorProps<T> = {
  label: string;
  value: T;
  onChange: (value: VariableValue) => void;
};

function NumberEditor({ label, value, onChange }: EditorProps<number>): React.JSX.Element {
  // Dragging from 1.5 to 2 shows 2.0, and dragging on still moves by tenths
  const [keptDecimals, setKeptDecimals] = useState(0);
  const useful = usefulDecimals(value);
  if (useful > keptDecimals) {
    setKeptDecimals(useful);
  }
  const decimals = Math.max(keptDecimals, countDecimals(value));
  return (
    <NumberInput
      isSteady
      fullWidth
      size="small"
      variant="filled"
      inputAriaLabel={label}
      value={value}
      precision={decimals}
      step={10 ** -keptDecimals}
      scrub={scrubFor(value, decimals)}
      onChange={onChange}
    />
  );
}

/** Takes the text when you are done, so that panels don't follow every letter. */
function TextEditor({ label, value, onChange }: EditorProps<string>): React.JSX.Element {
  const [draft, setDraft] = useState<string | undefined>();
  return (
    <TextField
      fullWidth
      size="small"
      variant="filled"
      value={draft ?? value}
      slotProps={{ htmlInput: { "aria-label": label } }}
      spellCheck={false}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          (event.target as HTMLElement).blur();
        } else if (event.key === "Escape") {
          setDraft(undefined);
        }
      }}
      onBlur={() => {
        if (draft != undefined && draft !== value) {
          onChange(draft);
        }
        setDraft(undefined);
      }}
    />
  );
}

function BooleanEditor({ label, value, onChange }: EditorProps<boolean>): React.JSX.Element {
  const { t } = useTranslation("variablesList");
  return (
    <ToggleButtonGroup
      fullWidth
      size="small"
      aria-label={label}
      value={value}
      onChange={(_event, next?: VariableValue | null) => {
        if (next != undefined) {
          onChange(next);
        }
      }}
    >
      <ToggleButton value={false}>{t("off")}</ToggleButton>
      <ToggleButton value={true}>{t("on")}</ToggleButton>
    </ToggleButtonGroup>
  );
}

/** Edits a variable's value in place, with what fits its type. */
export function VariableEditor({
  label,
  value,
  onChange,
  isJsonOpen,
  onToggleJson,
}: EditorProps<VariableValue> & {
  isJsonOpen: boolean;
  onToggleJson: () => void;
}): React.JSX.Element {
  switch (valueKind(value)) {
    case "number":
      return <NumberEditor label={label} value={value as number} onChange={onChange} />;
    case "boolean":
      return <BooleanEditor label={label} value={value as boolean} onChange={onChange} />;
    case "text":
      return <TextEditor label={label} value={value as string} onChange={onChange} />;
    case "color": {
      const color = value as string;
      const alphaType = color.length === 5 || color.length === 9 ? "alpha" : "none";
      return (
        <ColorPickerInput
          key={alphaType}
          hideClearButton
          label={label}
          alphaType={alphaType}
          value={color}
          onChange={(next) => {
            // It also reports a color that is still being typed
            if (next != undefined && isHexColor(next)) {
              onChange(next);
            }
          }}
        />
      );
    }
    case "json":
      return (
        <button
          type="button"
          className={classes.preview}
          aria-label={label}
          aria-expanded={isJsonOpen}
          onClick={onToggleJson}
        >
          {previewValue(value)}
        </button>
      );
  }
}
