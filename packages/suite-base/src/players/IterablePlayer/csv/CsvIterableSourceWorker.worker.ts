// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import { IterableSourceInitializeArgs } from "@digitalis/suite-base/players/IterablePlayer/IIterableSource";
import { WorkerIterableSourceWorker } from "@digitalis/suite-base/players/IterablePlayer/WorkerIterableSourceWorker";
import BrowserHttpReader from "@digitalis/suite-base/util/BrowserHttpReader";
import { recordingName } from "@digitalis/suite-base/util/compareSides";
import { proxiedFetch, setHttpProxyChannel } from "@digitalis/suite-base/util/httpProxy";

import { CsvIterableSource } from "./CsvIterableSource";

/** Every row is read to find the columns' types, so a remote file is downloaded first. */
async function download(url: string, credentials?: RequestCredentials): Promise<File> {
  const response = await proxiedFetch(url, { credentials }).catch(async (error: unknown) => {
    // Fails the same way, but explains it
    await new BrowserHttpReader(url, { credentials }).open();
    throw error;
  });
  if (!response.ok) {
    throw new Error(`Fetching remote file failed. <${url}> Status code: ${response.status}.`);
  }
  return new File([await response.blob()], recordingName(url));
}

export async function initialize(
  args: IterableSourceInitializeArgs,
): Promise<WorkerIterableSourceWorker> {
  setHttpProxyChannel(args.httpProxy);
  const urls = args.urls ?? (args.url != undefined ? [args.url] : []);
  const files =
    args.files ??
    (args.file
      ? [args.file]
      : await Promise.all(urls.map(async (url) => await download(url, args.credentials))));
  if (files.length === 0) {
    throw new Error("file or url required");
  }
  return Comlink.proxy(new WorkerIterableSourceWorker(new CsvIterableSource(files)));
}

Comlink.expose(initialize);
