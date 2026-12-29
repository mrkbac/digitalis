// SPDX-License-Identifier: MPL-2.0

import { type Decompress, loadWasmDecompress } from "../wasmDecompress";
import bz2WasmUrl from "./bz2.wasm";

export async function loadBz2Decompress(): Promise<Decompress> {
  return await loadWasmDecompress("bz2", bz2WasmUrl);
}
