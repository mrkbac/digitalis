// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/**
 * A zstd chunk must save at least this share of its size, or the chunk is stored uncompressed.
 * Kept low on purpose: chunks mix topics, and a chunk that is 90% image bytes still saves ~6%
 * from the small messages beside them (their record and index overhead), which is worth keeping.
 */
const MIN_SAVING = 0.02;

/**
 * McapWriter `compressChunk` that keeps zstd only where it pays off. Chunks that are nearly all
 * already compressed data (images, video) don't shrink; stored raw, every later read skips the
 * decompression.
 */
export function zstdIfSmaller(
  compressZstd: (data: Uint8Array) => Uint8Array,
): (data: Uint8Array) => { compression: string; compressedData: Uint8Array } {
  return (data) => {
    const compressed = compressZstd(data);
    return compressed.byteLength <= data.byteLength * (1 - MIN_SAVING)
      ? { compression: "zstd", compressedData: compressed }
      : { compression: "", compressedData: data };
  };
}
