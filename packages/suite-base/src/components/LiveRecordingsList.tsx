// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import { IconButton, TextField, Tooltip, Typography } from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";

import { formatByteSize } from "@digitalis/den/format";
import Catalog from "@digitalis/suite-base/components/Catalog/Catalog";
import { CatalogRecording } from "@digitalis/suite-base/components/Catalog/types";
import { useLiveCatalog } from "@digitalis/suite-base/components/Catalog/useLiveCatalog";
import {
  recordingFolderState,
  RecordingFolderButtons,
  refreshRecordingFolder,
} from "@digitalis/suite-base/components/RecordingFolderButtons";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  formatLiveHistoryMemory,
  liveHistorySettings,
} from "@digitalis/suite-base/players/liveHistory/liveHistorySettings";
import {
  HELD_FOR_FOLDER_BUDGETS,
  parseLiveRecordingName,
  supportsLiveRecording,
  supportsRecordingFolder,
} from "@digitalis/suite-base/players/liveHistory/liveRecordings";
import { downloadFiles } from "@digitalis/suite-base/util/download";

const NO_LAST_OPENED: ReadonlyMap<string, number> = new Map();

type Props = {
  /** Search query and its quick filters, see `filterRecordings`; kept locally when not given. */
  query?: string;
  onQueryChange?: (query: string) => void;
  lastOpenedByName?: ReadonlyMap<string, number>;
  /** Runs after a recording was opened as the data source. */
  onOpened?: () => void;
};

/**
 * Recordings of live sessions in the catalog view (list, grid, map; topics, previews, GPS tracks),
 * with a filter per machine, download and delete, the disk budget and the folder they move to.
 */
export function LiveRecordingsList({
  query: queryProp,
  onQueryChange: onQueryChangeProp,
  lastOpenedByName = NO_LAST_OPENED,
  onOpened,
}: Props): React.JSX.Element {
  const { t } = useTranslation("liveRecordings");
  const diskMiB = useStore(liveHistorySettings, (state) => state.diskMiB);
  const [localQuery, setLocalQuery] = useState("");
  const query = queryProp ?? localQuery;
  const onQueryChange = onQueryChangeProp ?? setLocalQuery;
  const [error, setError] = useState<string>();
  const liveCatalog = useLiveCatalog(t("title"));
  const { rescan, recordingOf } = liveCatalog;

  // The folder changed here or in Settings: recordings moved, or the folder's ones (dis)appear.
  useEffect(
    () =>
      recordingFolderState.subscribe(() => {
        void rescan?.();
      }),
    [rescan],
  );

  const run = useCallback(
    (action: () => Promise<unknown>) => {
      setError(undefined);
      action()
        .then(async () => {
          await rescan?.();
        })
        // The catalog header can pick a folder too.
        .finally(() => {
          void refreshRecordingFolder().catch(() => {});
        })
        .catch((err: unknown) => {
          if (!(err instanceof DOMException && err.name === "AbortError")) {
            setError(String(err));
          }
        });
    },
    [rescan],
  );

  const recordingActions = useCallback(
    (recording: CatalogRecording) => {
      const rec = recordingOf(recording);
      if (!rec) {
        return undefined;
      }
      return (
        <>
          <Tooltip title={t("download")}>
            <IconButton
              aria-label={t("download")}
              onClick={() => {
                // Not through run(): a download changes nothing, so nothing needs reindexing.
                setError(undefined);
                rec
                  .file()
                  .then((blob) => {
                    downloadFiles([{ blob, fileName: rec.name }]);
                  })
                  .catch((err: unknown) => {
                    setError(String(err));
                  });
              }}
            >
              <FileDownloadOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("delete")}>
            <IconButton
              aria-label={t("delete")}
              onClick={() => {
                run(rec.remove);
              }}
            >
              <DeleteOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </>
      );
    },
    [recordingOf, run, t],
  );

  const catalogFolder = useMemo(
    () => ({
      ...liveCatalog,
      recordingActions,
      open: async (recording: CatalogRecording, options?: { canSelect?: () => boolean }) => {
        await liveCatalog.open(recording, options);
        onOpened?.();
      },
      pickFolder: async () => {
        run(liveCatalog.pickFolder);
      },
    }),
    [liveCatalog, recordingActions, onOpened, run],
  );

  const { browserBytes } = liveCatalog;
  const recordingNow = liveCatalog.active
    .map((rec) => parseLiveRecordingName(rec.name).machine ?? t("liveSession"))
    .join(", ");

  let status: string | undefined;
  if (!supportsLiveRecording()) {
    status = t("unsupported");
  } else if (diskMiB === 0) {
    status = t("recordingOff");
  }

  return (
    <Stack gap={0.5} flex={1} style={{ minHeight: 0 }}>
      <Stack direction="row" alignItems="center" gap={1}>
        <Typography variant="caption" color="textSecondary" style={{ flex: "auto" }}>
          {status ?? (recordingNow !== "" ? t("recordingNow", { machines: recordingNow }) : "")}
        </Typography>
        {diskMiB > 0 && (
          <Typography
            variant="caption"
            color="textSecondary"
            title={t("budgetHint", { factor: HELD_FOR_FOLDER_BUDGETS })}
          >
            {t("budget", {
              used: formatByteSize(browserBytes),
              budget: formatLiveHistoryMemory(diskMiB),
            })}
          </Typography>
        )}
        {supportsRecordingFolder() && <RecordingFolderButtons onError={setError} />}
      </Stack>
      {error != undefined && (
        <Typography variant="body2" color="error">
          {error}
        </Typography>
      )}
      {/* The start page has its own search box; elsewhere (the dialog) the list brings one. */}
      {queryProp == undefined && (
        <TextField
          size="small"
          type="search"
          value={query}
          placeholder={t("search")}
          aria-label={t("search")}
          onChange={(event) => {
            onQueryChange(event.target.value);
          }}
        />
      )}
      <Catalog
        folder={catalogFolder}
        query={query}
        lastOpenedByName={lastOpenedByName}
        onQueryChange={onQueryChange}
      />
    </Stack>
  );
}
