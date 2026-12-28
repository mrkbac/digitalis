// SPDX-License-Identifier: MPL-2.0

// Prints the source lines behind the places in a crash report, using the source maps that every
// deploy serves next to its files:
//
//   node ci/crash-report-source.ts <origin> <file>:<line>:<column>...
//
// The origin is where the app runs. For an older version, use that deploy's own address.

import { type SourceMapPayload, SourceMap } from "node:module";

const [origin, ...places] = process.argv.slice(2);
if (origin == undefined || places.length === 0) {
  throw new Error("Usage: node ci/crash-report-source.ts <origin> <file>:<line>:<column>...");
}

const maps = new Map<string, Promise<SourceMap>>();

async function loadMap(file: string): Promise<SourceMap> {
  const response = await fetch(new URL(`${file}.map`, origin));
  // The host answers unknown paths with index.html
  if (!response.ok || response.headers.get("content-type")?.startsWith("text/html") === true) {
    throw new Error(`${file}.map is not on ${origin}. Was the crash in another version?`);
  }
  return new SourceMap((await response.json()) as SourceMapPayload);
}

for (const place of places) {
  const [, file, line, column] = /^((?:[\w-]+\.)?[0-9a-f]{16}\.js):(\d+):(\d+)$/.exec(place) ?? [];
  if (file == undefined) {
    throw new Error(`Not a place in a build file: ${place}`);
  }
  const map = maps.get(file) ?? loadMap(file);
  maps.set(file, map);
  const entry = (await map).findEntry(Number(line) - 1, Number(column) - 1);
  console.log(
    "originalSource" in entry
      ? `${place}  ${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1}`
      : `${place}  unknown`,
  );
}
