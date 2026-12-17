// SPDX-License-Identifier: MPL-2.0

import { Button } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  chooseRecordingFolder,
  forgetRecordingFolder,
  getRecordingFolder,
  moveLiveRecordingsToFolder,
  supportsRecordingFolder,
} from "@digitalis/suite-base/players/liveHistory/liveRecordings";

type FolderState = { name: string; permission: PermissionState } | undefined;

type Props = {
  /** Runs after the folder changed or recordings were moved to it. */
  onChanged?: () => Promise<void> | void;
  /** An error to show, or undefined to clear it. Closing the folder picker is not an error. */
  onError: (error: string | undefined) => void;
  /** "primary" in Settings, like its other buttons; "inherit" in toolbars. */
  color?: "inherit" | "primary";
};

/**
 * Pick, re-allow and stop using the folder finished live recordings move to. Shown in Settings and
 * next to the recordings list.
 */
export function RecordingFolderButtons({
  onChanged,
  onError,
  color = "inherit",
}: Props): React.JSX.Element {
  const { t } = useTranslation("liveRecordings");
  const [folder, setFolder] = useState<FolderState>();

  const refresh = useCallback(async () => {
    const handle = await getRecordingFolder();
    setFolder(
      handle && {
        name: handle.name,
        permission: await handle.queryPermission({ mode: "readwrite" }),
      },
    );
  }, []);

  useEffect(() => {
    void refresh().catch((err: unknown) => {
      onError(String(err));
    });
  }, [refresh, onError]);

  const run = (action: () => Promise<unknown>) => {
    onError(undefined);
    action()
      .then(async () => {
        await refresh();
        await onChanged?.();
      })
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          onError(String(err));
        }
      });
  };

  if (!supportsRecordingFolder()) {
    return <></>;
  }
  return (
    <>
      {folder && folder.permission !== "granted" && (
        <Button
          size="small"
          color={color}
          title={t("folderNeedsAccess", { name: folder.name })}
          onClick={() => {
            run(async () => {
              await (await getRecordingFolder())?.requestPermission({ mode: "readwrite" });
              await moveLiveRecordingsToFolder();
            });
          }}
        >
          {t("allowFolder")}
        </Button>
      )}
      <Button
        size="small"
        color={color}
        title={folder ? t("folderInUse", { name: folder.name }) : t("folderHint")}
        onClick={() => {
          run(async () => {
            await chooseRecordingFolder();
            await moveLiveRecordingsToFolder();
          });
        }}
      >
        {folder ? t("folderName", { name: folder.name }) : t("chooseFolder")}
      </Button>
      {folder && (
        <Button
          size="small"
          color={color}
          onClick={() => {
            run(forgetRecordingFolder);
          }}
        >
          {t("stopUsingFolder")}
        </Button>
      )}
    </>
  );
}
