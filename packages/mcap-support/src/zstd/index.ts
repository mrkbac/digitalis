// SPDX-License-Identifier: MPL-2.0

import { type Decompress, loadWasmDecompress } from "../wasmDecompress";
import zstdWasmUrl from "./zstd.wasm";

export type ZstdDecompress = Decompress;

export async function loadZstdDecompress(): Promise<ZstdDecompress> {
  return await loadWasmDecompress("zstd", zstdWasmUrl);
}
