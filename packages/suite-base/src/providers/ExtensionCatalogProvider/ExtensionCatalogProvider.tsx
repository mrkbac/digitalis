// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as _ from "lodash-es";
import React, { PropsWithChildren, useContext, useEffect, useState } from "react";
import { StoreApi, createStore } from "zustand";

import { pushAll } from "@digitalis/den/collection";
import Logger from "@digitalis/log";
import { RegisterMessageConverterArgs } from "@digitalis/suite";
import { AppSetting } from "@digitalis/suite-base/AppSetting";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import {
  ContributionPoints,
  ExtensionCatalog,
  ExtensionCatalogContext,
  ExtensionData,
  InstallExtensionsResult,
  LoadExtensionsResult,
} from "@digitalis/suite-base/context/ExtensionCatalogContext";
import {
  tryInstallSingleLoader,
  removeExtensionData,
} from "@digitalis/suite-base/providers/ExtensionCatalogProvider/utils";
import { buildContributionPoints } from "@digitalis/suite-base/providers/helpers/buildContributionPoints";
import { disposeUnusedSandboxes } from "@digitalis/suite-base/providers/helpers/extensionSandbox/runningSandboxes";
import type { SandboxOptions } from "@digitalis/suite-base/providers/helpers/extensionSandbox/sandboxedContributionPoints";
import { IExtensionLoader } from "@digitalis/suite-base/services/extension/IExtensionLoader";
import { Namespace } from "@digitalis/suite-base/types";
import { ExtensionInfo } from "@digitalis/suite-base/types/Extensions";
import { InstalledMessageConverter } from "@digitalis/suite-base/types/messageConverters";
import { cloudiniMessageConverter } from "@digitalis/suite-base/util/cloudini";
import { dracoMessageConverters } from "@digitalis/suite-base/util/draco";

const log = Logger.getLogger(__filename);

const BUILTIN_CONVERTERS: readonly InstalledMessageConverter[] = [
  cloudiniMessageConverter,
  ...dracoMessageConverters,
];

/** Adds the built-in converters (Cloudini, Draco) unless an installed extension converts the same
 * schemas (e.g. the store's Cloudini extension): the user's extension wins, and both running would
 * convert each message twice. */
function withBuiltinConverters(
  converters: readonly InstalledMessageConverter[],
): InstalledMessageConverter[] {
  const fromExtensions = converters.filter((c) => !BUILTIN_CONVERTERS.includes(c));
  const builtins = BUILTIN_CONVERTERS.filter(
    (builtin) =>
      !fromExtensions.some(
        (c) =>
          c.fromSchemaName === builtin.fromSchemaName && c.toSchemaName === builtin.toSchemaName,
      ),
  );
  return [...builtins, ...fromExtensions];
}

function createExtensionRegistryStore(
  loaders: readonly IExtensionLoader[],
  mockMessageConverters: readonly RegisterMessageConverterArgs<unknown>[] | undefined,
  isSandboxEnabled: () => boolean,
): StoreApi<ExtensionCatalog> {
  return createStore((set, get) => {
    // Keep refresh snapshots from overwriting a newer install or uninstall.
    let pending = Promise.resolve();
    async function enqueue<T>(operation: () => Promise<T>): Promise<T> {
      const result = pending.then(operation);
      pending = result.then(
        () => undefined,
        () => undefined,
      );
      return await result;
    }

    const sandboxOptions: SandboxOptions = {
      onSettingsChanged: () => {
        // The settings nodes come from functions, so a new object is what tells the sidebar
        set({ panelSettings: { ...get().panelSettings } });
      },
    };
    const getSandbox = () => (isSandboxEnabled() ? sandboxOptions : undefined);

    /** Stop the frames of extensions that were removed or replaced. */
    const stopUnusedSandboxes = () => {
      const state = get();
      disposeUnusedSandboxes(
        new Set(
          [
            ...(state.installedMessageConverters ?? []),
            ...(state.installedTopicAliasFunctions ?? []),
            ...state.installedTopicConverters,
            ...state.installedCameraModels.values(),
          ].map(({ sandbox }) => sandbox),
        ),
      );
    };

    const isExtensionInstalled = (extensionId: string) => {
      return get().loadedExtensions.has(extensionId);
    };

    const markExtensionAsInstalled = (extensionId: string) => {
      const updatedExtensions = new Set(get().loadedExtensions);
      updatedExtensions.add(extensionId);
      set({ loadedExtensions: updatedExtensions });
    };

    const unMarkExtensionAsInstalled = (extensionId: string) => {
      const updatedExtensions = new Set(get().loadedExtensions);
      updatedExtensions.delete(extensionId);
      set({ loadedExtensions: updatedExtensions });
    };

    const installExtensions = async (namespace: Namespace, extensions: ExtensionData[]) => {
      const namespaceLoaders = loaders.filter((loader) => loader.namespace === namespace);
      if (namespaceLoaders.length === 0) {
        throw new Error(`No extension loader found for namespace ${namespace}`);
      }
      const results = await promisesInBatch(extensions, namespaceLoaders);
      stopUnusedSandboxes();
      return results;
    };

    // Installs a single extension through all matching loaders sequentially.
    // Extracted from the promisesInBatch map callback to keep nesting within 4 levels.
    async function installExtensionWithLoaders(
      extension: ExtensionData,
      extensionLoaders: IExtensionLoader[],
    ): Promise<InstallExtensionsResult> {
      const loaderResults: Array<LoadExtensionsResult> = [];
      let extensionName = extension.file?.name ?? "Unknown extension";
      let mergedInfo: ExtensionInfo | undefined;
      let hasAnySuccess = false;

      for (const loader of extensionLoaders) {
        const result = await tryInstallSingleLoader(loader, extension, getSandbox());

        if (result.success) {
          extensionName = result.info.displayName || result.info.name || extensionName;

          // Only merge state once for the first successful installation
          if (!hasAnySuccess) {
            get().mergeState(result.info, result.contributionPoints);
            get().markExtensionAsInstalled(result.info.id);
            mergedInfo = result.info;
            hasAnySuccess = true;
          }
        }

        loaderResults.push(
          result.success
            ? { loaderType: result.loaderType, success: true }
            : { loaderType: result.loaderType, success: false, error: result.error },
        );
      }

      if (hasAnySuccess) {
        // At least one loader succeeded
        const failedCount = loaderResults.filter((r) => !r.success).length;
        return {
          success: true,
          info: mergedInfo!,
          extensionName,
          loaderResults,
          error: failedCount > 0 ? new Error("Some loaders failed") : undefined,
        };
      }

      return {
        success: false,
        error: new Error("All loaders failed"),
        extensionName,
        loaderResults,
      };
    }

    async function promisesInBatch(
      batch: ExtensionData[],
      extensionLoaders: IExtensionLoader[],
    ): Promise<InstallExtensionsResult[]> {
      return await Promise.all(
        batch.map(
          async (extension) => await installExtensionWithLoaders(extension, extensionLoaders),
        ),
      );
    }

    const mergeState = (
      info: ExtensionInfo,
      {
        messageConverters,
        panelSettings,
        panels,
        topicAliasFunctions,
        topicConverters,
        cameraModels,
        dataLoaders,
      }: ContributionPoints,
    ) => {
      // A reinstall (e.g. an update) replaces everything that namespace's old version contributed;
      // appending would keep the old converters and aliases running ahead of the new ones
      set((state) => {
        const rest = removeExtensionData({ id: info.id, namespace: info.namespace, state });
        return {
          installedExtensions: [info, ...(rest.installedExtensions ?? [])],
          installedPanels: { ...rest.installedPanels, ...panels },
          installedMessageConverters: withBuiltinConverters([
            ...rest.installedMessageConverters!,
            ...messageConverters,
          ]),
          installedTopicAliasFunctions: [
            ...rest.installedTopicAliasFunctions!,
            ...topicAliasFunctions,
          ],
          installedTopicConverters: [...rest.installedTopicConverters, ...topicConverters],
          panelSettings: { ...state.panelSettings, ...panelSettings },
          installedCameraModels: new Map([...rest.installedCameraModels, ...cameraModels]),
          installedDataLoaders: [...rest.installedDataLoaders, ...dataLoaders],
        };
      });
    };

    // Loads and registers a single extension from one loader into the shared
    // contribution points and installed-extensions list.
    // Extracted from the loadInBatch map callback to keep nesting within 4 levels.
    async function loadAndRegisterExtension(
      extension: ExtensionInfo,
      loader: IExtensionLoader,
      installedExtensions: ExtensionInfo[],
      contributionPoints: ContributionPoints,
      loadedExtensions: Set<string>,
    ): Promise<void> {
      try {
        installedExtensions.push(extension);

        const {
          messageConverters,
          panelSettings,
          panels,
          topicAliasFunctions,
          topicConverters,
          cameraModels,
          dataLoaders,
        } = contributionPoints;
        const { raw: unwrappedExtensionSource } = await loader.loadExtension(extension.id);
        const newContributionPoints = await buildContributionPoints(
          extension,
          unwrappedExtensionSource,
          getSandbox(),
        );

        Object.assign(panels, newContributionPoints.panels);
        _.merge(panelSettings, newContributionPoints.panelSettings);
        pushAll(messageConverters, newContributionPoints.messageConverters);
        pushAll(topicAliasFunctions, newContributionPoints.topicAliasFunctions);
        pushAll(topicConverters, newContributionPoints.topicConverters);
        pushAll(dataLoaders, newContributionPoints.dataLoaders);

        for (const [name, builder] of newContributionPoints.cameraModels) {
          if (cameraModels.has(name)) {
            log.warn(`Camera model "${name}" already registered, skipping.`);
            continue;
          }
          cameraModels.set(name, builder);
        }

        loadedExtensions.add(extension.id);
      } catch (err) {
        log.error(`Error loading extension ${extension.id}`, err);
      }
    }

    async function loadInBatch({
      batch,
      loader,
      installedExtensions,
      contributionPoints,
      loadedExtensions,
    }: {
      batch: ExtensionInfo[];
      loader: IExtensionLoader;
      installedExtensions: ExtensionInfo[];
      contributionPoints: ContributionPoints;
      loadedExtensions: Set<string>;
    }) {
      await Promise.all(
        batch.map(async (extension) => {
          await loadAndRegisterExtension(
            extension,
            loader,
            installedExtensions,
            contributionPoints,
            loadedExtensions,
          );
        }),
      );
    }

    const refreshAllExtensions = async () => {
      log.debug("Refreshing all extensions");
      if (loaders.length === 0) {
        return;
      }

      set({ loadedExtensions: new Set<string>() });
      const start = performance.now();
      const installedExtensions: ExtensionInfo[] = [];
      // Collected here and stored once below: one store update instead of one per extension
      const loadedExtensions = new Set<string>();
      const contributionPoints: ContributionPoints = {
        messageConverters: [],
        panels: {},
        panelSettings: {},
        topicAliasFunctions: [],
        topicConverters: [],
        cameraModels: new Map(),
        dataLoaders: [],
      };

      const processLoader = async (loader: IExtensionLoader) => {
        try {
          const extensions = await loader.getExtensions();
          await loadInBatch({
            batch: extensions,
            contributionPoints,
            installedExtensions,
            loader,
            loadedExtensions,
          });
        } catch (err: unknown) {
          log.error("Error loading extension list", err);
        }
      };

      const localLoaders = loaders.filter((loader) => loader.namespace === "local");
      await Promise.all(localLoaders.map(processLoader));

      log.info(
        `Loaded ${installedExtensions.length} extensions in ${(performance.now() - start).toFixed(1)}ms`,
      );

      set({
        // merged: an extension installed while this refresh ran stays marked
        loadedExtensions: new Set([...get().loadedExtensions, ...loadedExtensions]),
        installedExtensions,
        installedPanels: contributionPoints.panels,
        installedMessageConverters: withBuiltinConverters(contributionPoints.messageConverters),
        installedTopicAliasFunctions: contributionPoints.topicAliasFunctions,
        installedTopicConverters: contributionPoints.topicConverters,
        installedCameraModels: contributionPoints.cameraModels,
        installedDataLoaders: contributionPoints.dataLoaders,
        panelSettings: contributionPoints.panelSettings,
      });
      stopUnusedSandboxes();
    };

    const uninstallExtension = async (namespace: Namespace, id: string) => {
      const namespaceLoader = loaders.find((loader) => loader.namespace === namespace);
      if (!namespaceLoader) {
        throw new Error("No extension loader found for namespace " + namespace);
      }

      const extension = get().installedExtensions?.find(
        (ext) => ext.id === id && ext.namespace === namespace,
      );

      if (!extension) {
        return;
      }

      try {
        await namespaceLoader.uninstallExtension(extension.id);
      } catch (error) {
        log.warn(
          `Failed to uninstall extension ${extension.id} from loader ${namespaceLoader.type}:`,
          error,
        );
        throw error;
      }

      set((state) => {
        const remaining = removeExtensionData({
          id: extension.id,
          namespace: extension.namespace,
          state,
        });
        // a built-in converter the removed extension overrode takes over again
        return {
          ...remaining,
          installedMessageConverters:
            remaining.installedMessageConverters &&
            withBuiltinConverters(remaining.installedMessageConverters),
        };
      });

      const stillInstalled = get().installedExtensions?.some((ext) => ext.id === id) ?? false;
      if (!stillInstalled) {
        get().unMarkExtensionAsInstalled(id);
      }
      stopUnusedSandboxes();
    };

    return {
      installExtensions: async (namespace, extensions) =>
        await enqueue(async () => await installExtensions(namespace, extensions)),
      isExtensionInstalled,
      markExtensionAsInstalled,
      mergeState,
      refreshAllExtensions: async () => {
        await enqueue(refreshAllExtensions);
      },
      uninstallExtension: async (namespace, id) => {
        await enqueue(async () => {
          await uninstallExtension(namespace, id);
        });
      },
      unMarkExtensionAsInstalled,
      installedExtensions: loaders.length === 0 ? [] : undefined,
      installedMessageConverters: mockMessageConverters ?? withBuiltinConverters([]),
      installedPanels: {},
      installedTopicAliasFunctions: [],
      installedTopicConverters: [],
      installedCameraModels: new Map(),
      installedDataLoaders: [],
      loadedExtensions: new Set<string>(),
      panelSettings: _.merge(
        {},
        ...(mockMessageConverters ?? []).map(({ fromSchemaName, panelSettings }) =>
          _.mapValues(panelSettings, (settings) => ({ [fromSchemaName]: settings })),
        ),
      ),
    };
  });
}

export default function ExtensionCatalogProvider({
  children,
  loaders,
  mockMessageConverters,
}: PropsWithChildren<{
  loaders: readonly IExtensionLoader[];
  mockMessageConverters?: readonly RegisterMessageConverterArgs<unknown>[];
}>): React.JSX.Element {
  const appConfiguration = useContext(AppConfigurationContext);
  const [store] = useState(() =>
    createExtensionRegistryStore(
      loaders,
      mockMessageConverters,
      () =>
        appConfiguration != undefined &&
        (appConfiguration.get(AppSetting.EXTENSION_SANDBOX) ?? true) === true,
    ),
  );

  // Request an initial refresh on first mount
  const refreshAllExtensions = store.getState().refreshAllExtensions;
  useEffect(() => {
    refreshAllExtensions().catch((err: unknown) => {
      log.error(err);
    });
  }, [refreshAllExtensions]);

  // Restart the extensions when the person turns their sandbox on or off
  useEffect(() => {
    const restart = () => {
      refreshAllExtensions().catch((err: unknown) => {
        log.error(err);
      });
    };
    appConfiguration?.addChangeListener(AppSetting.EXTENSION_SANDBOX, restart);
    return () => {
      appConfiguration?.removeChangeListener(AppSetting.EXTENSION_SANDBOX, restart);
    };
  }, [appConfiguration, refreshAllExtensions]);

  return (
    <ExtensionCatalogContext.Provider value={store}>{children}</ExtensionCatalogContext.Provider>
  );
}
