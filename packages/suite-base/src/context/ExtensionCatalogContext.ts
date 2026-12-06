// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Context, createContext } from "react";
import { StoreApi } from "zustand";
import { useStoreWithEqualityFn } from "zustand/traditional";

import { CameraModelsMap } from "@digitalis/den/image/types";
import { useGuaranteedContext } from "@digitalis/hooks";
import { ExtensionPanelRegistration, Immutable, PanelSettings } from "@digitalis/suite";
import { ExtensionSettings } from "@digitalis/suite-base/components/PanelSettings/types";
import { TopicAliasFunctions } from "@digitalis/suite-base/players/TopicAliasingPlayer/TopicAliasingPlayer";
import { InstalledTopicConverter } from "@digitalis/suite-base/players/UserScriptPlayer/topicConverters";
import { TypeExtensionLoader } from "@digitalis/suite-base/services/extension/IExtensionLoader";
import { Namespace } from "@digitalis/suite-base/types";
import { ExtensionInfo, InstalledDataLoader } from "@digitalis/suite-base/types/Extensions";
import { InstalledMessageConverter } from "@digitalis/suite-base/types/messageConverters";

export type ExtensionData = {
  buffer: Uint8Array;
  file?: File;
};

export type RegisteredPanel = {
  extensionId: string;
  extensionName: string;
  extensionNamespace?: Namespace;
  registration: ExtensionPanelRegistration;
};

export type InstallExtensionsResult = {
  success: boolean;
  info?: ExtensionInfo;
  error?: unknown;
  extensionName?: string;
  loaderResults?: (Pick<LoadExtensionsResult, "loaderType" | "success"> & { error?: unknown })[];
};

export type LoadExtensionsResult = {
  loaderType: TypeExtensionLoader;
  success: boolean;
  error?: Error;
  info?: ExtensionInfo;
};

export type UseInstallingExtensionsState = {
  installFoxeExtensions: (extensionsData: ExtensionData[]) => Promise<void>;
};

export type UseInstallingExtensionsStateProps = {
  isPlaying: boolean;
  playerEvents: {
    play: (() => void) | undefined;
  };
};

export type ExtensionCatalog = Immutable<{
  downloadExtension: (url: string) => Promise<Uint8Array>;
  installExtensions: (
    namespace: Namespace,
    extensions: ExtensionData[],
  ) => Promise<InstallExtensionsResult[]>;
  isExtensionInstalled: (extensionId: string) => boolean;
  markExtensionAsInstalled: (extensionId: string) => void;
  mergeState: (info: ExtensionInfo, contributionPoints: ContributionPoints) => void;
  refreshAllExtensions: () => Promise<void>;
  uninstallExtension: (namespace: Namespace, id: string) => Promise<void>;
  unMarkExtensionAsInstalled: (extensionId: string) => void;

  loadedExtensions: Set<string>;
  installedExtensions: undefined | ExtensionInfo[];
  installedPanels: undefined | Record<string, RegisteredPanel>;
  installedMessageConverters: undefined | InstalledMessageConverter[];
  installedTopicAliasFunctions: undefined | TopicAliasFunctions;
  installedTopicConverters: InstalledTopicConverter[];
  installedCameraModels: CameraModelsMap;
  installedDataLoaders: InstalledDataLoader[];
  panelSettings: undefined | ExtensionSettings;
}>;

export type ContributionPoints = {
  panels: Record<string, RegisteredPanel>;
  messageConverters: InstalledMessageConverter[];
  topicAliasFunctions: TopicAliasFunctions;
  topicConverters: InstalledTopicConverter[];
  panelSettings: ExtensionSettings;
  cameraModels: CameraModelsMap;
  dataLoaders: InstalledDataLoader[];
};

// Annotated: TS 7.1 refuses to infer a declaration type for this self-referential store type (TS5088).
export const ExtensionCatalogContext: Context<undefined | StoreApi<ExtensionCatalog>> =
  createContext<undefined | StoreApi<ExtensionCatalog>>(undefined);

export function useExtensionCatalog<T>(selector: (registry: ExtensionCatalog) => T): T {
  const context = useGuaranteedContext(ExtensionCatalogContext);
  return useStoreWithEqualityFn(context, selector);
}

const EMPTY_PANEL_SETTINGS: ExtensionSettings = {};

export function getExtensionPanelSettings(
  reg: ExtensionCatalog,
): Record<string, Record<string, PanelSettings<unknown>>> {
  return reg.panelSettings ?? EMPTY_PANEL_SETTINGS;
}
