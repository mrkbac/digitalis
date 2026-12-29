// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import Logger from "@digitalis/log";
import { AllowedFileExtensions } from "@digitalis/suite-base/constants/allowedFileExtensions";
import { ExtensionData } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import {
  DataSourceArgs,
  IDataSourceFactory,
} from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useInstallingExtensionsState } from "@digitalis/suite-base/hooks/useInstallingExtensionsState";
import { useLayoutTransfer } from "@digitalis/suite-base/hooks/useLayoutTransfer";
import { showToast } from "@digitalis/suite-base/ui/toast";
import { extname } from "@digitalis/suite-base/util/path";

type UseHandleFiles = {
  handleFiles: (files: File[], handles?: FileSystemFileHandle[]) => Promise<void>;
};

type UseHandleFilesProps = {
  availableSources: readonly IDataSourceFactory[];
  selectSource: (sourceId: string, args?: DataSourceArgs) => void;
  isPlaying: boolean;
  playerEvents: {
    play: (() => void) | undefined;
    pause: (() => void) | undefined;
  };
};

const log = Logger.getLogger(__filename);

export function useHandleFiles({
  availableSources,
  selectSource,
  isPlaying,
  playerEvents: { play, pause },
}: UseHandleFilesProps): UseHandleFiles {
  const { installFoxeExtensions } = useInstallingExtensionsState({
    isPlaying,
    playerEvents: { play },
  });

  const { parseAndInstallLayout } = useLayoutTransfer();
  const { t } = useTranslation("openDialog");

  const handleFiles = useCallback(
    async (files: File[], handles?: FileSystemFileHandle[]) => {
      if (files.length === 0) {
        return;
      }

      const extensionsData: ExtensionData[] = [];
      const otherFiles: File[] = [];
      const layoutFiles: File[] = [];

      for (const file of files) {
        try {
          if (file.name.endsWith(AllowedFileExtensions.FOXE)) {
            const buffer = await file.arrayBuffer();
            extensionsData.push({ buffer: new Uint8Array(buffer), file });
          } else if (file.name.endsWith(AllowedFileExtensions.JSON)) {
            layoutFiles.push(file);
          } else {
            otherFiles.push(file);
          }
        } catch (error) {
          log.error(`Error reading file ${file.name}`, error);
        }
      }

      if (layoutFiles.length > 0) {
        pause?.();
        layoutFiles.forEach(async (file) => {
          await parseAndInstallLayout(file, "local");
        });
      }

      if (extensionsData.length > 0) {
        pause?.();
        await installFoxeExtensions(extensionsData);
      }

      if (otherFiles.length > 0) {
        const source = availableSources.find((s) =>
          otherFiles.some((file) => s.supportedFileTypes?.includes(extname(file.name)) ?? false),
        );

        // Prefer handles: they are kept in recents, so the file can be reopened after a reload
        const otherHandles = handles?.filter((h) => otherFiles.some((f) => f.name === h.name));
        if (source && otherHandles?.length === otherFiles.length) {
          selectSource(source.id, { type: "file", handles: otherHandles });
        } else if (source) {
          selectSource(source.id, { type: "file", files: otherFiles });
        } else {
          // Drops are filtered before, but any file can be shared to the installed app
          showToast(t("unsupportedFile", { name: otherFiles[0]!.name }), { variant: "error" });
        }
      }
    },
    [availableSources, installFoxeExtensions, parseAndInstallLayout, pause, selectSource, t],
  );

  return { handleFiles };
}
