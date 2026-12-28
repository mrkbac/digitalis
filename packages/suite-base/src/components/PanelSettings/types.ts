// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { PanelSettings, SettingsTreeAction } from "@digitalis/suite";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { ImmutableSettingsTree } from "@digitalis/suite-base/context/PanelStateContext";
import { SvgIconProps } from "@digitalis/theme";

export type InstalledPanelSettings = PanelSettings<unknown> & {
  /**
   * Replaces `handler` for a converter that runs outside the app's page.
   * @returns the topic's new config
   */
  handleRemotely?: (action: SettingsTreeAction, config: unknown) => Promise<unknown>;
};

/** By panel type, then by the schema the converter reads */
export type ExtensionSettings = Record<string, Record<string, InstalledPanelSettings>>;

export type BuildSettingsTreeProps = {
  config: Record<string, unknown> | undefined;
  extensionSettings: ExtensionSettings;
  messagePipelineState: () => MessagePipelineContext;
  panelType: string | undefined;
  settingsTree: ImmutableSettingsTree | undefined;
};

export type ActionMenuProps = {
  onReset: () => void;
  onShare: () => void;
  fontSize?: SvgIconProps["fontSize"];
};
