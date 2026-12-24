// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { ExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { Namespace } from "@digitalis/suite-base/types";

/** Matches what one installed extension contributed: the same id can be installed in several
 * namespaces, and each namespace's copy owns its own contributions. */
export function contributedBy(id: string, namespace: Namespace | undefined) {
  return (entry: { extensionId?: string; extensionNamespace?: string }): boolean =>
    entry.extensionId === id && entry.extensionNamespace === namespace;
}

type ContributionState = Pick<
  ExtensionCatalog,
  | "installedExtensions"
  | "installedPanels"
  | "installedMessageConverters"
  | "installedTopicAliasFunctions"
  | "installedTopicConverters"
  | "installedCameraModels"
  | "installedDataLoaders"
>;

export function removeExtensionData({
  id, // deleted extension id
  namespace, // deleted extension namespace
  state,
}: {
  id: string;
  namespace: Namespace | undefined;
  state: ContributionState;
}): ContributionState {
  const keep = _.negate(contributedBy(id, namespace));
  return {
    installedExtensions: state.installedExtensions?.filter(
      (ext) => !(ext.id === id && ext.namespace === namespace),
    ),
    installedPanels: _.pickBy(state.installedPanels, keep),
    installedMessageConverters: state.installedMessageConverters?.filter(keep),
    installedTopicAliasFunctions: state.installedTopicAliasFunctions?.filter(keep),
    installedTopicConverters: state.installedTopicConverters.filter(keep),
    installedCameraModels: new Map(
      [...state.installedCameraModels].filter(([, model]) => keep(model)),
    ),
    installedDataLoaders: state.installedDataLoaders.filter(keep),
  };
}
