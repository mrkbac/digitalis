// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { loadRewriteChunkDeps } from "@digitalis/mcap-support";

import { zstdIfSmaller } from "./compressChunk";

describe("zstdIfSmaller", () => {
  let zstd: ReturnType<typeof zstdIfSmaller>;
  beforeAll(async () => {
    zstd = zstdIfSmaller((await loadRewriteChunkDeps()).compressZstd);
  });

  it("compresses data that shrinks", () => {
    const data = new Uint8Array(64 * 1024).fill(7);
    const result = zstd(data);
    expect(result.compression).toBe("zstd");
    expect(result.compressedData.byteLength).toBeLessThan(data.byteLength / 10);
  });

  it("stores incompressible data as is", () => {
    const data = new Uint8Array(64 * 1024);
    crypto.getRandomValues(data);
    expect(zstd(data)).toEqual({ compression: "", compressedData: data });
  });
});
