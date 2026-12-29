// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import Panel from "@digitalis/suite-base/components/Panel";
import RawMessages from "@digitalis/suite-base/panels/RawMessages/RawMessages";
import { RAW_MESSAGES_DEFAULT_CONFIG } from "@digitalis/suite-base/panels/RawMessages/constants";

export default Panel(
  Object.assign(RawMessages, {
    panelType: "RawMessages",
    defaultConfig: RAW_MESSAGES_DEFAULT_CONFIG,
  }),
);
