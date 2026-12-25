// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { SnackbarKey, useSnackbar } from "notistack";
import { useCallback, useEffect, useRef } from "react";

import {
  ExtensionData,
  useExtensionCatalog,
  UseInstallingExtensionsState,
  UseInstallingExtensionsStateProps,
} from "@digitalis/suite-base/context/ExtensionCatalogContext";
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

  const { enqueueSnackbar, closeSnackbar } = useSnackbar();

  const progressSnackbarKeyRef = useRef<SnackbarKey>(`installing-extensions-${randomUUID()}`);
  const progressSnackbarKey = progressSnackbarKeyRef.current;

  useEffect(() => {
    const { installed, total } = progress;
    if (total === 0 || installed === total) {
      closeSnackbar(progressSnackbarKey);
      return;
    }

    enqueueSnackbar(`Installing ${total} extensions...`, {
      key: progressSnackbarKey,
      variant: "info",
      persist: true,
      preventDuplicate: true,
    });
  }, [progress, enqueueSnackbar, closeSnackbar, progressSnackbarKey]);

  const installFoxeExtensions = useCallback(
    async (extensionsData: ExtensionData[]) => {
      const total = extensionsData.length;
      setInstallingProgress({ installed: 0, total, inProgress: true });

      const isPlayingInitialState = isPlaying;

      try {
        let installed = 0;
        const errors = new Set<string>();

        // One at a time, so the progress snackbar advances per extension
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
          enqueueSnackbar(`Successfully installed all ${total} extensions.`, {
            variant: "success",
            preventDuplicate: true,
          });
          return;
        }
        if (installed > 0) {
          enqueueSnackbar(`Installed ${installed} of ${total} extensions successfully.`, {
            variant: "warning",
            preventDuplicate: true,
          });
        } else {
          enqueueSnackbar(`Failed to install all ${total} extensions.`, {
            variant: "error",
            preventDuplicate: true,
          });
        }
        enqueueSnackbar(`Details: ${[...errors].join(", ")}`, {
          variant: "error",
          preventDuplicate: true,
          persist: true,
        });
      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        enqueueSnackbar(`An error occurred during extension installation: ${errorMessage}`, {
          variant: "error",
        });
      } finally {
        if (isPlayingInitialState) {
          play?.();
        }
        setInstallingProgress(IDLE_INSTALLING_PROGRESS);
      }
    },
    [setInstallingProgress, isPlaying, enqueueSnackbar, installExtensions, play],
  );

  return { installFoxeExtensions };
}
