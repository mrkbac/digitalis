// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import Panel from "@digitalis/suite-base/components/Panel";
import { PanelExtensionAdapter } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import { RegisteredPanel } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { PanelConfig, SaveConfig } from "@digitalis/suite-base/types/panels";

type PanelProps = {
  config: PanelConfig;
  saveConfig: SaveConfig<PanelConfig>;
};

/** Wraps a panel that an installed extension registered as a regular panel. */
export function installedExtensionPanel(
  panelType: string,
  { registration }: RegisteredPanel,
): ReturnType<typeof Panel<PanelConfig, PanelProps>> {
  const PanelWrapper = ({ config, saveConfig }: PanelProps) => (
    <PanelExtensionAdapter
      config={config}
      saveConfig={saveConfig}
      initPanel={registration.initPanel}
    />
  );
  return Panel(Object.assign(PanelWrapper, { panelType, defaultConfig: {} }));
}
