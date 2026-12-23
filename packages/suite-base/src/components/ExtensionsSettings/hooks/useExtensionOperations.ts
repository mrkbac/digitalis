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
import { downloadMarketplaceExtension } from "@digitalis/suite-base/util/extensionMarketplace";

/**
 * Custom hook for handling extension install/uninstall operations.
 *
 * @param {UseExtensionOperationsOptions} options - Optional callbacks for success events
 * @returns {UseExtensionOperationsReturnHook} Extension operation handlers and state
 */
export function useExtensionOperations(
  options: UseExtensionOperationsOptions = {},
): UseExtensionOperationsReturnHook {
  const { onInstallSuccess, onUninstallSuccess } = options;
  const installExtensions = useExtensionCatalog((state) => state.installExtensions);
  const uninstallExtension = useExtensionCatalog((state) => state.uninstallExtension);
  const { enqueueSnackbar } = useSnackbar();
  const [operatingExtensionId, setOperatingExtensionId] = useState<string | undefined>();
  const [operationStatus, setOperationStatus] = useState<OperationStatus>(OperationStatus.IDLE);

  const handleInstall = useCallback(
    async (extension: Immutable<ExtensionMarketplaceDetail>) => {
      setOperatingExtensionId(extension.id);
      setOperationStatus(OperationStatus.INSTALLING);

      try {
        const buffer = await downloadMarketplaceExtension(extension);
        const [result] = await installExtensions("local", [{ buffer }]);
        if (result?.success !== true) {
          throw new Error(`Failed to install ${extension.name}`, { cause: result?.error });
        }
        enqueueSnackbar(`${extension.name} installed successfully`, { variant: "success" });
        onInstallSuccess?.(extension.id);
      } catch (error) {
        enqueueSnackbar(error instanceof Error ? error.message : "Failed to install extension", {
          variant: "error",
        });
      } finally {
        setOperatingExtensionId(undefined);
        setOperationStatus(OperationStatus.IDLE);
      }
    },
    [enqueueSnackbar, installExtensions, onInstallSuccess],
  );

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
