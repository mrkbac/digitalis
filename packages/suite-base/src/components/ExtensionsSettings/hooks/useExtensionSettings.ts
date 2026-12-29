// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect, useMemo, useState } from "react";
import { useDebounce } from "use-debounce";

import { useAsyncFn } from "@digitalis/hooks";
import Log from "@digitalis/log";
import { UseExtensionSettingsHook } from "@digitalis/suite-base/components/ExtensionsSettings/types";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { useExtensionMarketplace } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";
import { findInstalledExtension } from "@digitalis/suite-base/util/extensionMarketplace";

const log = Log.getLogger(__filename);

/** The entries whose name, publisher or description contains the text, by name. */
function matching<T extends { name: string; publisher: string; description: string }>(
  entries: readonly T[],
  text: string,
): T[] {
  const search = text.trim().toLowerCase();
  return entries
    .filter(({ name, publisher, description }) =>
      [name, publisher, description].join("\n").toLowerCase().includes(search),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

const useExtensionSettings = (): UseExtensionSettingsHook => {
  const [undebouncedFilterText, setUndebouncedFilterText] = useState<string>("");
  const [debouncedFilterText] = useDebounce(undebouncedFilterText, 50);

  const installed = useExtensionCatalog((state) => state.installedExtensions);
  const marketplace = useExtensionMarketplace();

  const [marketplaceEntries, refreshMarketplaceEntries] = useAsyncFn(
    async () => await marketplace.getAvailableExtensions(),
    [marketplace],
  );

  const marketplaceMap = useMemo(
    () => _.keyBy(marketplaceEntries.value ?? [], (entry) => entry.id),
    [marketplaceEntries],
  );

  const installedEntries = useMemo(() => {
    return (installed ?? []).map((entry) => {
      const marketplaceEntry = marketplaceMap[entry.id];
      if (marketplaceEntry != undefined) {
        return { ...marketplaceEntry, namespace: entry.namespace, version: entry.version };
      }

      return {
        id: entry.id,
        installed: true,
        name: entry.displayName,
        displayName: entry.displayName,
        description: entry.description,
        publisher: entry.publisher,
        homepage: entry.homepage,
        license: entry.license,
        version: entry.version,
        keywords: entry.keywords,
        namespace: entry.namespace,
        qualifiedName: entry.qualifiedName,
        readme: entry.readme,
        changelog: entry.changelog,
        size: entry.size,
      };
    });
  }, [installed, marketplaceMap]);

  useEffect(() => {
    refreshMarketplaceEntries().catch((error: unknown) => {
      log.error(error);
    });
  }, [refreshMarketplaceEntries]);

  const installedGroups = useMemo(
    () =>
      [
        ...Map.groupBy(matching(installedEntries, debouncedFilterText), (entry) =>
          String(entry.namespace),
        ),
      ].map(([namespace, entries]) => ({ namespace, entries })),
    [installedEntries, debouncedFilterText],
  );

  const availableEntries = useMemo(
    () =>
      matching(marketplaceEntries.value ?? [], debouncedFilterText).filter(
        (entry) => findInstalledExtension(installed, entry) == undefined,
      ),
    [marketplaceEntries, installed, debouncedFilterText],
  );

  return {
    setUndebouncedFilterText,
    marketplaceEntries,
    refreshMarketplaceEntries,
    undebouncedFilterText,
    installedGroups,
    availableEntries,
    debouncedFilterText,
  };
};

export default useExtensionSettings;
