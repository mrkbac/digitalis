// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { Immutable } from "@digitalis/suite";
import {
  FocusedExtension,
  UseExtensionOperationsReturnHook,
} from "@digitalis/suite-base/components/ExtensionsSettings/types";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";

export type ExtensionListProps = {
  title: string;
  entries: Immutable<ExtensionMarketplaceDetail>[];
  installed: boolean;
  /** Shared by all lists: one goes away while a search hides its extensions. */
  operations: UseExtensionOperationsReturnHook;
  selectExtension: (newFocusedExtension: FocusedExtension) => void;
};
