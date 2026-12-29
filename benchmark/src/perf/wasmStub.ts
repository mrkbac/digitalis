// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// Stands in for @foxglove/wasm-lz4 in the perf bundle: under Node its Emscripten loader looks for
// the WASM relative to the working directory. The bench file is zstd.
export default Object.assign(
  () => {
    throw new Error("lz4 is not available in the perf bench");
  },
  { isLoaded: Promise.resolve() },
);
