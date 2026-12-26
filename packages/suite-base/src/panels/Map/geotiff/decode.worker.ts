// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import { decodeChunk, type DecodedChunk, type DecodeJob } from "./decodeChunk";
import { registerFastDecoders } from "./decoders";

const ready = registerFastDecoders();

export const service = {
  async decode(job: DecodeJob): Promise<DecodedChunk> {
    await ready;
    const chunk = await decodeChunk(job);
    const { raster } = chunk;
    return Comlink.transfer(chunk, ["rgba" in raster ? raster.rgba.buffer : raster.values.buffer]);
  },
};

Comlink.expose(service);
