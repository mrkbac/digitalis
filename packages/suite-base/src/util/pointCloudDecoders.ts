// SPDX-License-Identifier: MPL-2.0

import { addPointCloudDecoder } from "@digitalis/message-path";
import { InstalledMessageConverter } from "@digitalis/suite-base/types/messageConverters";
import { cloudiniMessageConverter } from "@digitalis/suite-base/util/cloudini";
import { dracoMessageConverters } from "@digitalis/suite-base/util/draco";

function addDecoder(format: string, { converter }: InstalledMessageConverter): void {
  addPointCloudDecoder((message) =>
    "format" in message && message.format === format
      ? converter(message, {
          topic: "",
          schemaName: "",
          message,
          receiveTime: { sec: 0, nsec: 0 },
          sizeInBytes: 0,
        })
      : undefined,
  );
}

/** Lets message paths read the points of compressed clouds, as the 3D panel does. */
export function addPointCloudDecoders(): void {
  addDecoder("draco", dracoMessageConverters[0]!);
  addDecoder("cloudini", cloudiniMessageConverter);
}
