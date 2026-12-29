// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { AsyncState } from "@digitalis/hooks";
import { Immutable } from "@digitalis/suite";
import { OperationStatus } from "@digitalis/suite-base/components/types";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";

export type FocusedExtension = {
  installed: boolean;
  entry: Immutable<ExtensionMarketplaceDetail>;
};

export type EntryGroupedData = {
  namespace: string;
  entries: Immutable<ExtensionMarketplaceDetail>[];
};

export type UseExtensionSettingsHook = {
  setUndebouncedFilterText: (newFilterText: string) => void;
  marketplaceEntries: AsyncState<ExtensionMarketplaceDetail[]>;
  refreshMarketplaceEntries: () => Promise<ExtensionMarketplaceDetail[]>;
  undebouncedFilterText: string;
  /** Installed extensions that match the search, by namespace. */
  installedGroups: EntryGroupedData[];
  /** Marketplace extensions that match the search and aren't installed. */
  availableEntries: Immutable<ExtensionMarketplaceDetail>[];
  debouncedFilterText: string;
};

export type UseExtensionOperationsOptions = {
  onInstallSuccess?: (extensionId: string) => void;
  onUninstallSuccess?: (extensionId: string) => void;
};

export type UseExtensionOperationsReturnHook = {
  handleInstall: (extension: Immutable<ExtensionMarketplaceDetail>) => Promise<void>;
  handleUninstall: (extension: Immutable<ExtensionMarketplaceDetail>) => Promise<void>;
  /** The most recent pending operation, for views that show one extension. */
  operationStatus: OperationStatus;
  operationStatusOf: (extensionId: string) => OperationStatus;
  isOperating: (extensionId: string) => boolean;
};

export type ExtensionActionButtonProps = {
  extension: Immutable<ExtensionMarketplaceDetail>;
  onAction: (extension: Immutable<ExtensionMarketplaceDetail>) => Promise<void>;
  installed: boolean;
  isOperating: boolean;
  operationStatus: OperationStatus;
  /** Defaults to "small"; a phone list uses "large" for a touch-size target. */
  size?: "small" | "large";
  /** Defaults to "contained"; a list has too many of them to fill each one. */
  variant?: "contained" | "outlined";
};

export const ExtensionActionsLabel = {
  INSTALL: "Install",
  UNINSTALL: "Uninstall",
};

export const ExtensionOperationStatusLabel = {
  INSTALLING: "Installing...",
  UNINSTALLING: "Uninstalling...",
};
