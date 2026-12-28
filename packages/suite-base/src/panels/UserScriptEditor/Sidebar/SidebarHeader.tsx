// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import type { ReactNode } from "react";

import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { CardHeader } from "@digitalis/suite-base/ui";

import { USER_SCRIPTS_BUTTONS } from "../buttons";

export const SidebarHeader = ({
  title,
  subheader,
  onClose,
}: {
  title: string;
  subheader?: ReactNode;
  onClose: () => void;
}): React.JSX.Element => (
  <CardHeader
    title={title}
    subheader={subheader}
    action={<PanelIconButton button={USER_SCRIPTS_BUTTONS.collapseSidebar} onClick={onClose} />}
  />
);
