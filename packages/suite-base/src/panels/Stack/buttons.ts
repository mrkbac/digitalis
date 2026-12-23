// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { PanelButton } from "@digitalis/suite-base/components/PanelButton";
import { AddIcon, SplitRowsIcon, WindowIcon } from "@digitalis/theme/src/icons";

export const STACK_BUTTONS = {
  layout: { id: "stackLayout", icon: SplitRowsIcon, placement: "toolbar" },
  titleBars: { id: "stackTitleBars", icon: WindowIcon, placement: "toolbar" },
  add: { id: "stackAdd", icon: AddIcon, placement: "toolbar" },
} as const satisfies Record<string, PanelButton>;
