// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useMemo, useState } from "react";

import { Immutable } from "@digitalis/suite";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import Stack from "@digitalis/suite-base/components/Stack";
import { usePrompt } from "@digitalis/suite-base/hooks/usePrompt";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import {
  Button,
  Divider,
  IconButton,
  ListItemText,
  MenuItem,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@digitalis/suite-base/ui";
import { DeleteIcon } from "@digitalis/theme/src/icons";

import classes from "./MessageEditor.module.css";
import { MessageForm, canShowForm } from "./MessageForm";
import { MESSAGE_EDITOR_BUTTONS } from "./buttons";
import { ParsedMessage, sampleMessageJson, stringifyMessage } from "./messageJson";

export type MessageEditorMode = "form" | "json";

/** A named message saved in the panel config. */
export type MessagePreset = { name: string; value: string };

type Props = {
  datatypes: Immutable<RosDatatypes>;
  schemaName: string | undefined;
  /** Message as JSON text */
  value: string;
  /** Result of parseMessageJson(value), shared with the panel so it parses only once */
  parsed: ParsedMessage;
  onChange: (value: string) => void;
  mode: MessageEditorMode;
  onModeChange: (mode: MessageEditorMode) => void;
  presets: readonly MessagePreset[];
  onPresetsChange: (presets: MessagePreset[]) => void;
  /** Called with the number of form fields holding invalid input that is not in `value` yet */
  onInvalidFieldsChange?: (count: number) => void;
};

/**
 * Editor for a message or service request: a form generated from the message definition, with a
 * raw JSON mode, presets and a reset-to-template action.
 */
export function MessageEditor(props: Props): React.JSX.Element {
  const { datatypes, schemaName, value, parsed, onChange, mode, onModeChange } = props;
  const formAvailable = canShowForm(datatypes, schemaName);
  const showForm = mode === "form" && formAvailable && parsed.value != undefined;
  const template = useMemo(() => sampleMessageJson(datatypes, schemaName), [datatypes, schemaName]);

  let body: React.JSX.Element;
  if (showForm) {
    body = (
      <MessageForm
        datatypes={datatypes}
        schemaName={schemaName!}
        value={parsed.value}
        onChange={(newValue) => {
          onChange(stringifyMessage(newValue));
        }}
        onInvalidFieldsChange={props.onInvalidFieldsChange}
      />
    );
  } else if (mode === "form" && formAvailable) {
    body = (
      <Stack gap={1} alignItems="flex-start">
        <Typography variant="body2" color="error">
          The form cannot show invalid JSON: {parsed.error}
        </Typography>
        <Button
          size="small"
          variant="outlined"
          onClick={() => {
            onModeChange("json");
          }}
        >
          Fix in JSON
        </Button>
      </Stack>
    );
  } else {
    body = (
      <TextField
        variant="outlined"
        className={classes.textarea}
        multiline
        size="small"
        fullWidth
        placeholder="Enter the message as JSON"
        value={value}
        error={parsed.error != undefined}
        slotProps={{ htmlInput: { "aria-label": "Message JSON", spellCheck: false } }}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  }

  return (
    <Stack flex="auto" gap={1} overflow="hidden">
      <Stack direction="row" alignItems="center" gap={0.5}>
        <Tooltip title={formAvailable ? "" : "No message definition available for a form"}>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={formAvailable ? mode : "json"}
            disabled={!formAvailable}
            onChange={(_event, newMode: MessageEditorMode | null) => {
              if (newMode) {
                onModeChange(newMode);
              }
            }}
          >
            <ToggleButton value="form">Form</ToggleButton>
            <ToggleButton value="json">JSON</ToggleButton>
          </ToggleButtonGroup>
        </Tooltip>
        <Stack flex="auto" />
        <PresetMenu
          presets={props.presets}
          onPresetsChange={props.onPresetsChange}
          value={value}
          parsed={parsed}
          onChange={onChange}
        />
        {template != undefined && (
          <PanelIconButton
            button={MESSAGE_EDITOR_BUTTONS.resetToTemplate}
            disabled={value === template}
            onClick={() => {
              onChange(template);
            }}
          >
            <MESSAGE_EDITOR_BUTTONS.resetToTemplate.icon fontSize="small" />
          </PanelIconButton>
        )}
      </Stack>
      <div className={classes.body}>{body}</div>
    </Stack>
  );
}

function PresetMenu(
  props: Pick<Props, "presets" | "onPresetsChange" | "value" | "parsed" | "onChange">,
): React.JSX.Element {
  const { presets, onPresetsChange, value, parsed, onChange } = props;
  const [anchor, setAnchor] = useState<HTMLElement>();
  const [prompt, promptModal] = usePrompt();

  const savePreset = async () => {
    setAnchor(undefined);
    const name = (
      await prompt({ title: "Save preset", label: "Name", placeholder: "My message" })
    )?.trim();
    if (!name) {
      return;
    }
    // Saving under an existing name updates that preset
    onPresetsChange([...presets.filter((p) => p.name !== name), { name, value }]);
  };

  return (
    <>
      <PanelIconButton
        button={MESSAGE_EDITOR_BUTTONS.presets}
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
      >
        <MESSAGE_EDITOR_BUTTONS.presets.icon fontSize="small" />
      </PanelIconButton>
      <Menu
        anchorEl={anchor}
        open={anchor != undefined}
        onClose={() => {
          setAnchor(undefined);
        }}
      >
        {presets.map((preset) => (
          <MenuItem
            key={preset.name}
            selected={preset.value === value}
            onClick={() => {
              onChange(preset.value);
              setAnchor(undefined);
            }}
          >
            <ListItemText>{preset.name}</ListItemText>
            <IconButton
              size="small"
              edge="end"
              aria-label={`Delete preset ${preset.name}`}
              className={classes.deletePreset}
              onClick={(event) => {
                event.stopPropagation();
                onPresetsChange(presets.filter((p) => p !== preset));
              }}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </MenuItem>
        ))}
        {presets.length === 0 && (
          <MenuItem disabled>
            <ListItemText secondary="Save messages you send often" />
          </MenuItem>
        )}
        <Divider />
        <MenuItem disabled={parsed.value == undefined} onClick={() => void savePreset()}>
          Save current as preset…
        </MenuItem>
      </Menu>
      {promptModal}
    </>
  );
}
