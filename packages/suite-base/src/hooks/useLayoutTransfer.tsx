// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useCallback } from "react";

import { useMountedState } from "@digitalis/hooks";
import {
  LayoutData,
  useCurrentLayoutActions,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import useCallbackWithToast from "@digitalis/suite-base/hooks/useCallbackWithToast";
import { useLayoutNavigation } from "@digitalis/suite-base/hooks/useLayoutNavigation";
import { Layout } from "@digitalis/suite-base/services/ILayoutStorage";
import { Namespace } from "@digitalis/suite-base/types";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { downloadTextFile } from "@digitalis/suite-base/util/download";
import {
  decodeLayoutTrust,
  encodeLayoutTrust,
  validateLayoutData,
} from "@digitalis/suite-base/util/layout";
import { basename, extname } from "@digitalis/suite-base/util/path";
import showOpenFilePicker from "@digitalis/suite-base/util/showOpenFilePicker";
import { toError } from "@digitalis/suite-base/util/toError";

import { useLayoutManager } from "../context/LayoutManagerContext";

type UseLayoutTransfer = {
  importLayout: () => Promise<void>;
  /** Downloads a layout with its unsaved changes, by default the one in use. */
  exportLayout: (item?: Layout) => Promise<void>;
  /**
   * Saves and selects a layout; rejects with AbortError if the optional signal is cancelled.
   * `untrusted` also marks linked layouts that contain no user scripts yet. `from` is stored as
   * Layout.from (e.g. to recognize layouts installed from a link).
   */
  parseAndInstallLayout: (
    file: File,
    namespace: Namespace,
    signal?: AbortSignal,
    options?: { untrusted?: boolean; from?: string },
  ) => Promise<Layout | undefined>;
};

/** Shares layout import/export behavior across file and launch entry points. */
export function useLayoutTransfer(): UseLayoutTransfer {
  const isMounted = useMountedState();
  const layoutManager = useLayoutManager();
  const { onSelectLayout } = useLayoutNavigation();
  const { getCurrentLayoutState } = useCurrentLayoutActions();
  const { dialogActions } = useWorkspaceActions();

  const parseAndInstallLayout = useCallback(
    async (
      file: File,
      namespace: Namespace = "local",
      signal?: AbortSignal,
      options?: { untrusted?: boolean; from?: string },
    ) => {
      const layoutName = basename(file.name, extname(file.name));
      const content = await file.text();

      if (!isMounted()) {
        return;
      }
      signal?.throwIfAborted();

      let parsedState: unknown;
      try {
        parsedState = JSON.parse(content);
      } catch (err: unknown) {
        showToast(`${file.name} is not a valid layout: ${toError(err).message}`, {
          variant: "error",
        });
        return;
      }

      if (typeof parsedState !== "object" || !parsedState) {
        showToast(`${file.name} is not a valid layout`, { variant: "error" });
        return;
      }

      let parsedLayout: LayoutData;
      try {
        parsedLayout = validateLayoutData(parsedState);
      } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        showToast(`${file.name} is not a valid layout: ${errorMessage}`, {
          variant: "error",
        });
        return;
      }

      const { data, untrusted } = decodeLayoutTrust(parsedLayout);
      const newLayout = await layoutManager.saveNewLayout({
        name: layoutName,
        data,
        permission: namespace === "org" ? "ORG_WRITE" : "CREATOR_WRITE",
        from: options?.from,
        untrusted:
          options?.untrusted === true ||
          untrusted === true ||
          Object.keys(data.userNodes ?? {}).length > 0,
      });

      signal?.throwIfAborted();
      void onSelectLayout(newLayout);
      // An imported layout is there to be seen: leave the Open screen for the workspace.
      dialogActions.dataSource.close();

      return newLayout;
    },
    [isMounted, layoutManager, onSelectLayout, dialogActions.dataSource],
  );

  const importLayout = useCallbackWithToast(async () => {
    const picked = await showOpenFilePicker({
      multiple: true,
      excludeAcceptAllOption: false,
      types: [
        {
          description: "JSON Files",
          accept: {
            "application/json": [".json"],
          },
        },
      ],
    });

    await Promise.all(picked.map(async ({ file }) => await parseAndInstallLayout(file)));
  }, [parseAndInstallLayout]);

  const exportLayout = useCallbackWithToast(
    async (item?: Layout) => {
      const { selectedLayout } = getCurrentLayoutState();
      const id = item?.id ?? selectedLayout?.id;
      if (id == undefined) {
        return;
      }

      const layout = await layoutManager.getLayout(id);
      // The newest edits of the layout in use may not be stored yet
      const isSelected = id === selectedLayout?.id;
      const data = isSelected ? selectedLayout.data : (layout?.working ?? layout?.baseline)?.data;
      if (!data) {
        return;
      }
      const name = (isSelected ? selectedLayout.name : layout?.name)?.trim() ?? "";
      const layoutName = name.length > 0 ? name : "lichtblick-layout";
      const content = JSON.stringify(encodeLayoutTrust(data, layout ?? {}), undefined, 2) ?? "";
      downloadTextFile(content, `${layoutName}.json`);
    },
    [getCurrentLayoutState, layoutManager],
  );

  return { importLayout, exportLayout, parseAndInstallLayout };
}
