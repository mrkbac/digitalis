// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useRef } from "react";

import {
  ExtensionData,
  useExtensionCatalog,
  UseInstallingExtensionsState,
  UseInstallingExtensionsStateProps,
} from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { showToast, closeToast } from "@digitalis/suite-base/ui/toast";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";

import {
  IDLE_INSTALLING_PROGRESS,
  useInstallingExtensionsStore,
} from "./useInstallingExtensionsStore";

export function useInstallingExtensionsState({
  isPlaying,
  playerEvents: { play },
}: UseInstallingExtensionsStateProps): UseInstallingExtensionsState {
  const installExtensions = useExtensionCatalog((state) => state.installExtensions);
  const setInstallingProgress = useInstallingExtensionsStore(
    (state) => state.setInstallingProgress,
  );
  const progress = useInstallingExtensionsStore((state) => state.installingProgress);

  const progressstringRef = useRef<string>(`installing-extensions-${randomUUID()}`);
  const progressstring = progressstringRef.current;

  useEffect(() => {
    const { installed, total } = progress;
    if (total === 0 || installed === total) {
      closeToast(progressstring);
      return;
    }

    showToast(`Installing ${total} extensions...`, {
      key: progressstring,
      variant: "info",
      persist: true,
    });
  }, [progress, progressstring]);

  const installFoxeExtensions = useCallback(
    async (extensionsData: ExtensionData[]) => {
      const total = extensionsData.length;
      setInstallingProgress({ installed: 0, total, inProgress: true });

      const isPlayingInitialState = isPlaying;

      try {
        let installed = 0;
        const errors = new Set<string>();

        // One at a time, so the progress toast advances per extension
        for (const extension of extensionsData) {
          for (const { success, error } of await installExtensions("local", [extension])) {
            if (success) {
              installed++;
            } else {
              errors.add(toError(error).message);
            }
          }
          setInstallingProgress({ installed, total, inProgress: true });
        }

        if (errors.size === 0) {
          showToast(`Successfully installed all ${total} extensions.`, {
            variant: "success",
          });
          return;
        }
        if (installed > 0) {
          showToast(`Installed ${installed} of ${total} extensions successfully.`, {
            variant: "warning",
          });
        } else {
          showToast(`Failed to install all ${total} extensions.`, {
            variant: "error",
          });
        }
        showToast(`Details: ${[...errors].join(", ")}`, {
          variant: "error",
          persist: true,
        });
      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        showToast(`An error occurred during extension installation: ${errorMessage}`, {
          variant: "error",
        });
      } finally {
        if (isPlayingInitialState) {
          play?.();
        }
        setInstallingProgress(IDLE_INSTALLING_PROGRESS);
      }
    },
    [setInstallingProgress, isPlaying, installExtensions, play],
  );

  return { installFoxeExtensions };
}
