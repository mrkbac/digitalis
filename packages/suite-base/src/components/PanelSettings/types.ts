// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { SvgIconProps } from "@mui/material";

import { PanelSettings } from "@digitalis/suite";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { ImmutableSettingsTree } from "@digitalis/suite-base/context/PanelStateContext";

export type ExtensionSettings = Record<string, Record<string, PanelSettings<unknown>>>;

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
