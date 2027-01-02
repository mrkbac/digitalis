// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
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
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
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
import { IconButton, TextField, Tooltip, Typography } from "@digitalis/suite-base/ui";
import { downloadFiles } from "@digitalis/suite-base/util/download";
import { DeleteIcon, DownloadIcon } from "@digitalis/theme/src/icons";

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
  const narrow = useNarrowWindow();
  const folder = useStore(recordingFolderState, (state) => state.folder);
  const diskMiB = useStore(liveHistorySettings, (state) => state.diskMiB);
  const [localQuery, setLocalQuery] = useState("");
  const query = queryProp ?? localQuery;
  const onQueryChange = onQueryChangeProp ?? setLocalQuery;
  const [error, setError] = useState<string>();
  const liveCatalog = useLiveCatalog(t("title"));
  const { rescan, recordingOf } = liveCatalog;

  // In a narrow window its buttons, which read it too, may not show
  useEffect(() => {
    if (supportsRecordingFolder()) {
      void refreshRecordingFolder().catch((err: unknown) => {
        setError(String(err));
      });
    }
  }, []);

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
              <DownloadIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("delete")}>
            <IconButton
              aria-label={t("delete")}
              onClick={() => {
                run(rec.remove);
              }}
            >
              <DeleteIcon fontSize="small" />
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
      // In a narrow window the folder's own buttons are enough
      pickFolder: narrow
        ? undefined
        : async () => {
            run(liveCatalog.pickFolder);
          },
    }),
    [liveCatalog, recordingActions, onOpened, run, narrow],
  );

  const { browserBytes } = liveCatalog;
  // A machine's session and the clip of an alert can be written at the same time
  const recordingNow = _.uniq(
    liveCatalog.active.map((rec) => parseLiveRecordingName(rec.name).machine ?? t("liveSession")),
  ).join(", ");

  let status: string | undefined;
  if (!supportsLiveRecording()) {
    status = t("unsupported");
  } else if (diskMiB === 0) {
    status = t("recordingOff");
  }

  if (recordingNow !== "") {
    status ??= t("recordingNow", { machines: recordingNow });
  }
  const budget =
    diskMiB > 0
      ? t("budget", {
          used: formatByteSize(browserBytes),
          budget: formatLiveHistoryMemory(diskMiB),
        })
      : undefined;
  const folderButtons = supportsRecordingFolder() && <RecordingFolderButtons onError={setError} />;
  // Its recordings are missing from the list until then, so say so beside it
  const needsAccess = folder != undefined && folder.permission !== "granted";
  const showsFolder = !narrow || needsAccess;

  return (
    <Stack gap={0.5} flex={1} style={{ minHeight: 0 }}>
      {/* A narrow window has the storage and the folder in the catalog's own line */}
      {(showsFolder || status != undefined) && (
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography variant="caption" color="textSecondary" style={{ flex: "auto" }}>
            {status}
          </Typography>
          {!narrow && budget != undefined && (
            <Typography
              variant="caption"
              color="textSecondary"
              title={t("budgetHint", { factor: HELD_FOR_FOLDER_BUDGETS })}
            >
              {budget}
            </Typography>
          )}
          {showsFolder && folderButtons}
        </Stack>
      )}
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
        info={budget}
        extraOptions={showsFolder ? undefined : folderButtons}
      />
    </Stack>
  );
}
