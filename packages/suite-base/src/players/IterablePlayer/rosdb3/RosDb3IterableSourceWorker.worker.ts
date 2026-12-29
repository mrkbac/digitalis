// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import * as Comlink from "@foxglove/comlink";

import { IterableSourceInitializeArgs } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { WorkerIterableSourceWorker } from "@digitalis/suite-base/players/IterablePlayer/WorkerIterableSourceWorker";

import { RemoteFile } from "./RemoteFile";
import { RosDb3IterableSource } from "./RosDb3IterableSource";

export async function initialize(
  args: IterableSourceInitializeArgs,
): Promise<WorkerIterableSourceWorker> {
  const urls = args.urls ?? (args.url != undefined ? [args.url] : undefined);
  const files = args.file
    ? [args.file]
    : (args.files ??
      (urls &&
        (await Promise.all(
          urls.map(async (url) => await RemoteFile.open(url, args.credentials)),
        ))));
  if (!files) {
    throw new Error("files or urls required");
  }
  const source = new RosDb3IterableSource(files);
  const wrapped = new WorkerIterableSourceWorker(source);
  return Comlink.proxy(wrapped);
}

Comlink.expose(initialize);
