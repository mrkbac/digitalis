// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useSnackbar } from "notistack";
import { useCallback, useState } from "react";

import { Immutable } from "@digitalis/suite";
import {
  UseExtensionOperationsOptions,
  UseExtensionOperationsReturnHook,
} from "@digitalis/suite-base/components/ExtensionsSettings/types";
import { OperationStatus } from "@digitalis/suite-base/components/types";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";

/**
 * Custom hook for handling extension install/uninstall operations.
 * Installing only explains how to: see handleInstall.
 *
 * @param {UseExtensionOperationsOptions} options - Optional callbacks for success events
 * @returns {UseExtensionOperationsReturnHook} Extension operation handlers and state
 */
export function useExtensionOperations(
  options: UseExtensionOperationsOptions = {},
): UseExtensionOperationsReturnHook {
  const { onUninstallSuccess } = options;
  const uninstallExtension = useExtensionCatalog((state) => state.uninstallExtension);
  const { enqueueSnackbar } = useSnackbar();
  const [operatingExtensionId, setOperatingExtensionId] = useState<string | undefined>();
  const [operationStatus, setOperationStatus] = useState<OperationStatus>(OperationStatus.IDLE);

  // The app doesn't install from the marketplace itself, only .foxe files the user drops on it.
  const handleInstall = useCallback(async () => {
    enqueueSnackbar(
      "Marketplace extensions can't be installed from here. Download the .foxe file and drop it on the app.",
      { variant: "error" },
    );
  }, [enqueueSnackbar]);

  const handleUninstall = useCallback(
    async (extension: Immutable<ExtensionMarketplaceDetail>) => {
      setOperatingExtensionId(extension.id);
      setOperationStatus(OperationStatus.UNINSTALLING);

      try {
        await uninstallExtension(extension.namespace ?? "local", extension.id);
        enqueueSnackbar(`${extension.name} uninstalled successfully`, { variant: "success" });
        onUninstallSuccess?.(extension.id);
      } catch (error) {
        enqueueSnackbar(error instanceof Error ? error.message : "Failed to uninstall extension", {
          variant: "error",
        });
      } finally {
        setOperatingExtensionId(undefined);
        setOperationStatus(OperationStatus.IDLE);
      }
    },
    [enqueueSnackbar, onUninstallSuccess, uninstallExtension],
  );

  const isOperating = useCallback(
    (extensionId: string) => operatingExtensionId === extensionId,
    [operatingExtensionId],
  );

  return {
    handleInstall,
    handleUninstall,
    operationStatus,
    operatingExtensionId,
    isOperating,
  };
}
