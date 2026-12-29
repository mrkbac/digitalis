// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { toSec } from "@foxglove/rostime";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import Stack from "@digitalis/suite-base/components/Stack";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { Button, IconButton, TextField, Typography } from "@digitalis/suite-base/ui";
import { CloseIcon } from "@digitalis/theme/src/icons";

import { PreviewPlayer } from "./PreviewPlayer";
import classes from "./RecordingDetails.module.css";
import { formatStart, lengthCaption } from "./RecordingThumbnail";
import type { PreviewFrame } from "./preview";
import { wallStart } from "./search";
import { CatalogRecording } from "./types";

export function RecordingDetails({
  recording,
  initialFilter = "",
  loadPreview,
  onOpen,
  onClose,
  actions,
}: {
  recording: CatalogRecording;
  /** E.g. the `topic:` term of the catalog search, so matching topics show first. */
  initialFilter?: string;
  loadPreview?: (topic: string) => Promise<PreviewFrame[]>;
  onOpen: () => void;
  onClose: () => void;
  /** More buttons next to Open, e.g. download and delete for live recordings. */
  actions?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation("catalog");
  const { timeZone } = useAppTimeFormat();
  const [filter, setFilter] = useState(initialFilter);

  const durationSec =
    recording.start && recording.end ? toSec(recording.end) - toSec(recording.start) : undefined;

  const topics = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (recording.topics ?? []).filter(
      (topic) =>
        topic.name.toLowerCase().includes(needle) || topic.schema.toLowerCase().includes(needle),
    );
  }, [recording.topics, filter]);

  return (
    <Stack className={classes.root}>
      <Stack direction="row" alignItems="center" gap={1}>
        <Typography variant="h5" noWrap className={classes.name}>
          {recording.name}
        </Typography>
        <IconButton
          size="small"
          onClick={onClose}
          aria-label={t("closeDetails")}
          title={t("closeDetails")}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>
      <Typography variant="body2" color="textSecondary">
        {[wallStart(recording) && formatStart(recording, timeZone), lengthCaption(recording)]
          .filter(Boolean)
          .join(" · ")}
      </Typography>
      {recording.description != undefined && (
        <Typography variant="body2" color="textSecondary">
          {recording.description}
        </Typography>
      )}
      <PreviewPlayer recording={recording} loadPreview={loadPreview} />
      <Stack direction="row" gap={1}>
        <Button variant="contained" onClick={onOpen} style={{ flex: "auto" }}>
          {t("openRecording")}
        </Button>
        {actions}
      </Stack>
      <TextField
        size="small"
        value={filter}
        placeholder={t("searchTopics", {
          count: recording.topics?.length ?? 0,
        })}
        onChange={(event) => {
          setFilter(event.target.value);
        }}
      />
      <div className={classes.topics}>
        {topics.length === 0 && (
          <Typography variant="body2" color="textSecondary">
            {recording.topics ? t("noTopicMatches") : t("noTopics")}
          </Typography>
        )}
        {topics.map((topic) => (
          <div key={topic.name} className={classes.topic}>
            <Typography variant="body2" noWrap title={topic.name}>
              <TopicName name={topic.name} />
            </Typography>
            <Typography variant="body2" className={classes.numeric}>
              {topic.messages?.toLocaleString() ?? "–"}
            </Typography>
            <Typography variant="caption" noWrap title={topic.schema} color="textSecondary">
              {topic.schema}
            </Typography>
            <Typography variant="caption" className={classes.numeric} color="textSecondary">
              {topic.messages != undefined && durationSec != undefined && durationSec > 0
                ? t("hz", { hz: (topic.messages / durationSec).toFixed(1) })
                : ""}
            </Typography>
          </div>
        ))}
      </div>
    </Stack>
  );
}
