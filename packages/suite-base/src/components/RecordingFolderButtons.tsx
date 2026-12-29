// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { createStore, useStore } from "zustand";

import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import {
  chooseRecordingFolder,
  forgetRecordingFolder,
  getRecordingFolder,
  HELD_FOR_FOLDER_BUDGETS,
  listLiveRecordings,
  moveLiveRecordingsToFolder,
} from "@digitalis/suite-base/players/liveHistory/liveRecordings";
import { Button } from "@digitalis/suite-base/ui";

type FolderState = { name: string; permission: PermissionState } | undefined;

/**
 * The picked folder and its access, shared by every place the buttons show (Settings, the
 * recordings list), so a change in one shows in the other. Subscribe to rescan after a change.
 */
export const recordingFolderState = createStore<{ folder: FolderState }>()(() => ({
  folder: undefined,
}));

let refreshGeneration = 0;

/** Re-read the picked folder into `recordingFolderState`, e.g. after another place picked one. */
export async function refreshRecordingFolder(): Promise<void> {
  // Refreshes may finish out of order; only the latest may write, so an older one can't bring
  // back a folder that was forgotten or replaced meanwhile.
  const generation = ++refreshGeneration;
  const handle = await getRecordingFolder();
  const folder = handle && {
    name: handle.name,
    permission: await handle.queryPermission({ mode: "readwrite" }),
  };
  // Subscribers rescan the recordings, so only tell them about a change
  if (
    generation === refreshGeneration &&
    !_.isEqual(folder, recordingFolderState.getState().folder)
  ) {
    recordingFolderState.setState({ folder });
  }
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
    void refreshRecordingFolder().catch((err: unknown) => {
      onError(String(err));
    });
  }, [onError]);

  const run = (action: () => Promise<unknown>) => {
    onError(undefined);
    action()
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          onError(String(err));
        }
      })
      // Also after a failed move: the folder was picked or allowed before it.
      .finally(() => {
        void refreshRecordingFolder().catch(() => {});
      });
  };

  const stopUsing = async () => {
    const picked = await getRecordingFolder();
    // Without a folder, the disk budget applies to recordings still in browser storage again,
    // including the one being written once it finishes (its size isn't known yet).
    const count = (await listLiveRecordings()).filter((rec) => rec.location === "browser").length;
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
    // Another tab or place may have picked a different folder while the prompt was open.
    if (picked) {
      await forgetRecordingFolder(picked);
    }
  };

  return (
    <>
      {folder && folder.permission !== "granted" && (
        <Button
          size="small"
          color={color}
          title={t("folderNeedsAccess", { name: folder.name, factor: HELD_FOR_FOLDER_BUDGETS })}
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
