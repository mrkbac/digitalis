// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/** A zstd chunk must save at least this share of its size, or the chunk is stored uncompressed. */
const MIN_SAVING = 0.1;

/**
 * McapWriter `compressChunk` that keeps zstd only where it pays off. Chunks of already compressed
 * data (images, video, point cloud codecs) barely shrink; stored raw, every later read skips the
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
