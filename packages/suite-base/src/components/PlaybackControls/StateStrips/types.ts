// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";

/** The values of each path, and the range the playback bar covered when they were read */
export type StateSamples = {
  byPath: Readonly<Record<string, PathSampleColumns | undefined>>;
  start: Time;
  end: Time;
};
