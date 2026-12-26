// SPDX-License-Identifier: MPL-2.0

import StopCircleIcon from "@mui/icons-material/StopCircle";
import VideocamOutlinedIcon from "@mui/icons-material/VideocamOutlined";
import { useTranslation } from "react-i18next";

import { canRecordClip } from "@digitalis/suite-base/components/AgentChat/capturePanel";
import { useRecordVideo } from "@digitalis/suite-base/components/RecordVideo/useRecordVideo";

import { AppBarIconButton } from "./AppBarIconButton";

/** Opens the Record video dialog; while a video records, stops it in the same place. */
export function RecordVideoButton({ disabled }: { disabled: boolean }): React.ReactNode {
  const { t } = useTranslation("appBar");
  const state = useRecordVideo((store) => store.state);
  const show = useRecordVideo((store) => store.show);
  if (!canRecordClip()) {
    return undefined;
  }
  const recording = state.phase === "recording";
  const title = recording ? t("stopRecordingVideo") : t("recordVideo");
  return (
    <AppBarIconButton
      title={title}
      aria-label={title}
      data-testid="record-video-button"
      disabled={disabled && !recording}
      color={recording ? "error" : "inherit"}
      onClick={recording ? state.stop : show}
    >
      {recording ? <StopCircleIcon /> : <VideocamOutlinedIcon />}
    </AppBarIconButton>
  );
}
