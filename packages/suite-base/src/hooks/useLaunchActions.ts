// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect } from "react";

import { useLatest } from "@digitalis/hooks";
import {
  RecentSource,
  usePlayerSelection,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useLaunchAction } from "@digitalis/suite-base/util/launchAction";
import {
  canReadHandles,
  offerReopen,
  REOPEN_LAST_FILE_KEY,
} from "@digitalis/suite-base/util/reopenFiles";

function lastRecording(recents: readonly RecentSource[]): RecentSource | undefined {
  return _.maxBy(
    recents.filter((recent) => recent.type === "file" || recent.sourceId === "remote-file"),
    (recent) => recent.lastOpened ?? 0,
  );
}

/**
 * Runs what a shortcut of the installed app's icon asks for. The Open screen shows in every case:
 * the source that is open stays until another one opens.
 */
export function useLaunchActions({ openConnection }: { openConnection: () => void }): void {
  const action = useLaunchAction((state) => state.action);
  const { recentSources, recentsLoaded = false, selectRecent } = usePlayerSelection();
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
    // The browser shows its file picker only after a click or tap, which a launch into an open
    // window counts as and one that starts the app doesn't
    if (navigator.userActivation.isActive) {
      openFile.open().catch((err: unknown) => {
        console.error(err);
      });
    }
  }, [action, dataSource, openConnection, openFile, recentSources, recentsLoaded, selectRecentRef]);
}
