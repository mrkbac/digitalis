// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Immutable, MessageEvent, RegisterMessageConverterArgs } from "@digitalis/suite";
import { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import type { ConversionResult } from "@digitalis/suite-base/providers/helpers/extensionSandbox/ExtensionRuntime";
import { Namespace } from "@digitalis/suite-base/types";

export type InstalledMessageConverter = RegisterMessageConverterArgs<unknown> & {
  extensionNamespace?: Namespace;
  extensionId?: string;
  /** Where the converter runs, if not in the app's page */
  sandbox?: string;
  /** Replaces `converter` for one that runs outside the app's page */
  convertRemotely?: (
    event: Immutable<MessageEvent>,
    variables: Readonly<GlobalVariables> | undefined,
  ) => Promise<ConversionResult>;
};
