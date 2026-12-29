// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Immutable } from "@digitalis/suite";
import { FocusedExtension } from "@digitalis/suite-base/components/ExtensionsSettings/types";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";

export type ExtensionListProps = {
  title: string;
  entries: Immutable<ExtensionMarketplaceDetail>[];
  installed: boolean;
  selectExtension: (newFocusedExtension: FocusedExtension) => void;
};
