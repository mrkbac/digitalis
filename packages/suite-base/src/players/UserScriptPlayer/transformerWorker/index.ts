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

import { sharedWorkerBaseApi } from "@digitalis/suite-base/players/UserScriptPlayer/sharedWorkerBaseApi";
import generateRosLib from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/generateRosLib";
import transform from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/transform";
import { transpileAnalysis } from "@digitalis/suite-base/players/UserScriptPlayer/transformerWorker/transpileAnalysis";
import { enforceFetchIsBlocked } from "@digitalis/suite-base/util/workers";

const api = {
  ...sharedWorkerBaseApi(),
  transform: enforceFetchIsBlocked(transform),
  generateRosLib,
  transpileAnalysis,
};

export type TransformerWorkerApi = typeof api;

(global as unknown as SharedWorkerGlobalScope).onconnect = (connectEvent: MessageEvent) => {
  const port = connectEvent.ports[0];
  if (!port) {
    throw new Error("TransformWorker connect requires at least 1 message port.");
  }
  Comlink.expose(api, port);
};
