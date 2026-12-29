// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useLatest } from "@digitalis/hooks";
import Logger from "@digitalis/log";
import { AllowedFileExtensions } from "@digitalis/suite-base/constants/allowedFileExtensions";
import {
  RecentSource,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { readSharedFiles, useLaunchAction } from "@digitalis/suite-base/util/launchAction";
import {
  canReadHandles,
  offerReopen,
  REOPEN_LAST_FILE_KEY,
} from "@digitalis/suite-base/util/reopenFiles";

const log = Logger.getLogger(__filename);

function lastRecording(recents: readonly RecentSource[]): RecentSource | undefined {
  return _.maxBy(
    recents.filter((recent) => recent.type === "file" || recent.sourceId === "remote-file"),
    (recent) => recent.lastOpened ?? 0,
  );
}

/**
 * Runs what a launch of the installed app asks for. The Open screen shows until a source opens;
 * the one that is open stays until then.
 */
export function useLaunchActions({
  openConnection,
  openFiles,
}: {
  openConnection: () => void;
  openFiles: (files: File[], handles: FileSystemFileHandle[]) => Promise<void>;
}): void {
  const { t } = useTranslation("openDialog");
  const action = useLaunchAction((state) => state.action);
  const {
    getSelectionCount,
    recentSources,
    recentsLoaded = false,
    selectRecent,
  } = usePlayerSelection();
  const openFilesRef = useLatest(openFiles);
  // The offer below can wait while extensions add the source that opens the file
  const selectRecentRef = useLatest(selectRecent);
  const { dataSource, openFile } = useWorkspaceActions().dialogActions;

  useEffect(() => {
    if (action == undefined) {
      return;
    }
    if (action === "last") {
      if (!recentsLoaded) {
        return;
      }
      useLaunchAction.setState({ action: undefined });
      const recent = lastRecording(recentSources);
      if (recent?.current === true) {
        dataSource.close();
        return;
      }
      dataSource.open("start");
      if (recent == undefined) {
        return;
      }
      const reopen = () => {
        void selectRecentRef.current(recent.id);
      };
      void canReadHandles(recent.handles ?? []).then((readable) => {
        // Without a click or tap in the app, the browser can't ask for permission
        if (readable || navigator.userActivation.isActive) {
          reopen();
        } else {
          offerReopen(recent.title, reopen, REOPEN_LAST_FILE_KEY);
        }
      });
      return;
    }
    useLaunchAction.setState({ action: undefined });
    if (action === "connect") {
      openConnection();
      return;
    }
    dataSource.open("start");
    if (action === "shared") {
      const { shareId } = useLaunchAction.getState();
      const selectionCount = getSelectionCount?.();
      void (async () => {
        try {
          const handles = await readSharedFiles(shareId);
          const files = await Promise.all(handles.map(async (handle) => await handle.getFile()));
          // Any website can send a form to the address that receives shared files, so they must not
          // install anything
          const installable = files.find((file) =>
            [AllowedFileExtensions.FOXE, AllowedFileExtensions.JSON].some((extension) =>
              file.name.endsWith(extension),
            ),
          );
          if (installable) {
            showToast(t("unsupportedFile", { name: installable.name }), { variant: "error" });
            return;
          }
          // The user may have opened something else while the files were read
          if (getSelectionCount?.() === selectionCount) {
            await openFilesRef.current(files, handles);
          }
        } catch (error) {
          log.error("Failed to open the shared files", error);
          showToast(t("sharedFileFailed"), { variant: "error" });
        }
      })();
      return;
    }
    // The browser shows its file picker only after a click or tap, which a launch into an open
    // window counts as and one that starts the app doesn't
    if (navigator.userActivation.isActive) {
      openFile.open().catch((err: unknown) => {
        console.error(err);
      });
    }
  }, [
    action,
    dataSource,
    getSelectionCount,
    openConnection,
    openFile,
    openFilesRef,
    recentSources,
    recentsLoaded,
    selectRecentRef,
    t,
  ]);
}
