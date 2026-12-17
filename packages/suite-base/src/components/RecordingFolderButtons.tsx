// SPDX-License-Identifier: MPL-2.0

import { Button } from "@mui/material";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { createStore, useStore } from "zustand";

import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { liveHistorySettings } from "@digitalis/suite-base/players/liveHistory/liveHistorySettings";
import {
  chooseRecordingFolder,
  countLiveRecordingsOverBudget,
  forgetRecordingFolder,
  getRecordingFolder,
  moveLiveRecordingsToFolder,
} from "@digitalis/suite-base/players/liveHistory/liveRecordings";

type FolderState = { name: string; permission: PermissionState } | undefined;

const MIB = 1024 * 1024;

/**
 * The picked folder and its access, shared by every place the buttons show (Settings, the
 * recordings list), so a change in one shows in the other. Subscribe to rescan after a change.
 */
export const recordingFolderState = createStore<{ folder: FolderState }>()(() => ({
  folder: undefined,
}));

async function refresh(): Promise<void> {
  const handle = await getRecordingFolder();
  recordingFolderState.setState({
    folder: handle && {
      name: handle.name,
      permission: await handle.queryPermission({ mode: "readwrite" }),
    },
  });
}

type Props = {
  /** An error to show, or undefined to clear it. Closing the folder picker is not an error. */
  onError: (error: string | undefined) => void;
  /** "primary" in Settings, like its other buttons; "inherit" in toolbars. */
  color?: "inherit" | "primary";
};

/**
 * Pick, re-allow and stop using the folder finished live recordings move to. Shown in Settings and
 * next to the recordings list; callers check `supportsRecordingFolder()`.
 */
export function RecordingFolderButtons({ onError, color = "inherit" }: Props): React.JSX.Element {
  const { t } = useTranslation("liveRecordings");
  const folder = useStore(recordingFolderState, (state) => state.folder);
  const [confirm, confirmModal] = useConfirm();

  useEffect(() => {
    void refresh().catch((err: unknown) => {
      onError(String(err));
    });
  }, [onError]);

  const run = (action: () => Promise<unknown>) => {
    onError(undefined);
    action()
      .then(refresh)
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          onError(String(err));
        }
      });
  };

  const stopUsing = async () => {
    // Recordings held back for the folder count against the budget again once it's gone.
    const count = await countLiveRecordingsOverBudget(liveHistorySettings.getState().diskMiB * MIB);
    if (
      count > 0 &&
      (await confirm({
        title: t("stopUsingFolder"),
        prompt: t("stopUsingFolderDeletes", { count }),
        ok: t("stopUsingFolder"),
        variant: "danger",
      })) !== "ok"
    ) {
      return;
    }
    await forgetRecordingFolder();
  };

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
            run(stopUsing);
          }}
        >
          {t("stopUsingFolder")}
        </Button>
      )}
      {confirmModal}
    </>
  );
}
