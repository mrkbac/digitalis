// SPDX-License-Identifier: MPL-2.0

import TuneIcon from "@mui/icons-material/Tune";
import {
  Checkbox,
  Chip,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  IconButton,
  TextField,
  Tooltip,
} from "@mui/material";
import { ReactElement } from "react";
import { useTranslation } from "react-i18next";

import Stack from "@lichtblick/suite-base/components/Stack";
import { useWorkspaceActions } from "@lichtblick/suite-base/context/Workspace/useWorkspaceActions";
import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";

/** The user's own instructions, sent with every question after the fixed system prompt */
export const INSTRUCTIONS_SETTING = "agent.instructions";
/** Whether a long answer that finishes while the browser tab is hidden shows a notification */
export const NOTIFY_SETTING = "agent.notifyWhenDone";

const PRESETS = [
  "presetBrief",
  "presetGerman",
  "presetMetric",
  "presetTables",
  "presetBeginner",
] as const;

/** The instructions to send, or undefined when there are none */
export function useAgentInstructions(): string | undefined {
  const [instructions] = useAppConfigurationValue<string>(INSTRUCTIONS_SETTING);
  const trimmed = instructions?.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** The agent's section in the app settings: custom instructions and the finished notice. */
export function AgentSettings(): ReactElement {
  const { t } = useTranslation("agentChat");
  const [instructions = "", setInstructions] =
    useAppConfigurationValue<string>(INSTRUCTIONS_SETTING);
  const [notify = false, setNotify] = useAppConfigurationValue<boolean>(NOTIFY_SETTING);
  const lines = instructions.split("\n");

  // A preset is a line of its own: a click adds it, a second click takes it out again.
  const togglePreset = (preset: string) => {
    const next = lines.includes(preset)
      ? lines.filter((line) => line !== preset)
      : [...lines.filter((line) => line.trim() !== ""), preset];
    void setInstructions(next.join("\n"));
  };

  return (
    <Stack gap={2}>
      <Stack gap={1}>
        <FormLabel>{t("instructionsLabel")}</FormLabel>
        <TextField
          multiline
          minRows={3}
          maxRows={10}
          fullWidth
          placeholder={t("instructionsPlaceholder")}
          value={instructions}
          onChange={(event) => void setInstructions(event.target.value)}
          slotProps={{ htmlInput: { "aria-label": t("instructionsLabel") } }}
        />
        <Stack direction="row" gap={0.5} flexWrap="wrap">
          {PRESETS.map((key) => {
            const preset = t(key);
            const on = lines.includes(preset);
            return (
              <Chip
                key={key}
                size="small"
                label={preset}
                color={on ? "primary" : "default"}
                variant={on ? "filled" : "outlined"}
                aria-pressed={on}
                onClick={() => {
                  togglePreset(preset);
                }}
              />
            );
          })}
        </Stack>
        <FormHelperText>{t("instructionsHelp")}</FormHelperText>
      </Stack>
      <Stack>
        <FormControlLabel
          control={
            <Checkbox
              checked={notify}
              onChange={(_event, checked) => {
                void setNotify(checked);
                // The browser asks once; a denial leaves the unread dot on the Agent tab.
                if (checked && "Notification" in window) {
                  void Notification.requestPermission();
                }
              }}
            />
          }
          label={t("notifyLabel")}
        />
        <FormHelperText>{t("notifyHelp")}</FormHelperText>
      </Stack>
    </Stack>
  );
}

/** Shown in the chat header while custom instructions are set; opens them in the settings. */
export function InstructionsIndicator(): ReactElement | undefined {
  const { t } = useTranslation("agentChat");
  const instructions = useAgentInstructions();
  const { dialogActions } = useWorkspaceActions();
  if (instructions == undefined) {
    return undefined;
  }
  return (
    <Tooltip title={`${t("instructionsOn")}: ${instructions}`}>
      <IconButton
        size="small"
        color="primary"
        aria-label={t("instructionsOn")}
        onClick={() => {
          dialogActions.preferences.open("agent");
        }}
      >
        <TuneIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}
