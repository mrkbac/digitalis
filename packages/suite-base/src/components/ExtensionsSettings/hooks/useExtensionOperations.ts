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
import {
  downloadMarketplaceExtension,
  isSameMarketplaceId,
} from "@digitalis/suite-base/util/extensionMarketplace";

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
  const installedExtensions = useExtensionCatalog((state) => state.installedExtensions);
  const { enqueueSnackbar } = useSnackbar();
  // Each pending install or uninstall, by marketplace ID: several can run at once
  const [operations, setOperations] = useState<ReadonlyMap<string, OperationStatus>>(new Map());

  const begin = useCallback((id: string, status: OperationStatus) => {
    setOperations((current) => new Map(current).set(id, status));
  }, []);
  const end = useCallback((id: string) => {
    setOperations((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);

  const handleInstall = useCallback(
    async (extension: Immutable<ExtensionMarketplaceDetail>) => {
      if (operations.has(extension.id)) {
        return;
      }
      begin(extension.id, OperationStatus.INSTALLING);

      try {
        const buffer = await downloadMarketplaceExtension(extension);
        const [result] = await installExtensions("local", [{ buffer }]);
        if (result?.success !== true) {
          throw new Error(`Failed to install ${extension.name}`, { cause: result?.error });
        }
        const installedId = result.info?.id;
        if (installedId != undefined && !isSameMarketplaceId(installedId, extension.id)) {
          // Install and Uninstall find the extension by its marketplace ID, so this one would be
          // installed without a way to remove it here
          await uninstallExtension("local", installedId);
          throw new Error(
            `The download for ${extension.name} is a different extension (${installedId}). It was not installed.`,
          );
        }
        enqueueSnackbar(`${extension.name} installed successfully`, { variant: "success" });
        onInstallSuccess?.(installedId ?? extension.id);
      } catch (error) {
        enqueueSnackbar(error instanceof Error ? error.message : "Failed to install extension", {
          variant: "error",
        });
      } finally {
        end(extension.id);
      }
    },
    [
      begin,
      end,
      enqueueSnackbar,
      installExtensions,
      onInstallSuccess,
      operations,
      uninstallExtension,
    ],
  );

  const handleUninstall = useCallback(
    async (extension: Immutable<ExtensionMarketplaceDetail>) => {
      if (operations.has(extension.id)) {
        return;
      }
      const namespace = extension.namespace ?? "local";
      // The installed ID can differ from the marketplace ID in case and punctuation
      const installed = installedExtensions?.find(
        (info) => info.namespace === namespace && isSameMarketplaceId(info.id, extension.id),
      );
      begin(extension.id, OperationStatus.UNINSTALLING);

      try {
        await uninstallExtension(namespace, installed?.id ?? extension.id);
        enqueueSnackbar(`${extension.name} uninstalled successfully`, { variant: "success" });
        onUninstallSuccess?.(installed?.id ?? extension.id);
      } catch (error) {
        enqueueSnackbar(error instanceof Error ? error.message : "Failed to uninstall extension", {
          variant: "error",
        });
      } finally {
        end(extension.id);
      }
    },
    [
      begin,
      end,
      enqueueSnackbar,
      installedExtensions,
      onUninstallSuccess,
      operations,
      uninstallExtension,
    ],
  );

  const isOperating = useCallback(
    (extensionId: string) => operations.has(extensionId),
    [operations],
  );
  const operationStatusOf = useCallback(
    (extensionId: string) => operations.get(extensionId) ?? OperationStatus.IDLE,
    [operations],
  );
  // The most recent pending operation, for views that show one extension
  const operationStatus = [...operations.values()].at(-1) ?? OperationStatus.IDLE;

  return {
    handleInstall,
    handleUninstall,
    operationStatus,
    operationStatusOf,
    isOperating,
  };
}
