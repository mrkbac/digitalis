// SPDX-License-Identifier: MPL-2.0

import { useTranslation } from "react-i18next";

import {
  canRecordVideo,
  useRecordVideo,
} from "@digitalis/suite-base/components/RecordVideo/useRecordVideo";
import { RecordVideoIcon, StopRecordingIcon } from "@digitalis/theme/src/icons";

import { AppBarIconButton } from "./AppBarIconButton";

/** Opens the Record video dialog; while a video records, stops it in the same place. */
export function RecordVideoButton({ disabled }: { disabled: boolean }): React.ReactNode {
  const { t } = useTranslation("appBar");
  const state = useRecordVideo((store) => store.state);
  const show = useRecordVideo((store) => store.show);
  if (!canRecordVideo()) {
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
      {recording ? <StopRecordingIcon /> : <RecordVideoIcon />}
    </AppBarIconButton>
  );
}
