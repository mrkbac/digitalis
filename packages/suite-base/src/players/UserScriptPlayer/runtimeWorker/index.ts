// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2019-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import * as Comlink from "@foxglove/comlink";

import {
  processMessages,
  registerScript,
} from "@digitalis/suite-base/players/UserScriptPlayer/runtimeWorker/registry";
import { sharedWorkerBaseApi } from "@digitalis/suite-base/players/UserScriptPlayer/sharedWorkerBaseApi";
import { enforceFetchIsBlocked } from "@digitalis/suite-base/util/workers";

const api = {
  ...sharedWorkerBaseApi(),
  // Just check fetch is blocked on registration, don't slow down message processing.
  registerScript: enforceFetchIsBlocked(registerScript),
  processMessages,
};

export type RuntimeWorkerApi = typeof api;

(global as unknown as SharedWorkerGlobalScope).onconnect = (event: MessageEvent) => {
  Comlink.expose(api, event.ports[0]);
};
