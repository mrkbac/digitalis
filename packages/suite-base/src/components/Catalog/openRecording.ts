// SPDX-License-Identifier: MPL-2.0

import {
  BlobReadable,
  ChunkCache,
  MCAP_MAGIC,
  type McapIndexedReader,
  McapRecoveryScanner,
  type McapTypes,
  openCachedMcapReader,
} from "@digitalis/mcap-core";

/**
 * Up to this size, a file without a summary is read from start to end to list it like the others.
 * Larger ones would keep the page busy for too long.
 */
const MAX_SCAN_BYTES = 64 * 1024 * 1024;
/** Scanned in one go; the page can respond in between. */
const SCAN_STEP_BYTES = 1024n * 1024n;

async function isCutOffInHeader(file: Blob): Promise<boolean> {
  const start = MCAP_MAGIC.length + 9; // the header record's opcode and length
  if (file.size < start) {
    return true;
  }
  const length = new DataView(await file.slice(start - 8, start).arrayBuffer());
  return BigInt(file.size) < BigInt(start) + length.getBigUint64(0, true);
}

/**
 * A reader on a recording's summary. For an MCAP without a usable one (written without, or cut off)
 * the summary is rebuilt in memory; undefined if the file is too large for that or has no chunks.
 * It still opens: the player scans it from the start. Throws for anything else.
 */
export async function openRecording(
  file: Blob,
  decompressHandlers: McapTypes.DecompressHandlers,
): Promise<McapIndexedReader | undefined> {
  const readable = new BlobReadable(file);
  const chunkCache = new ChunkCache();
  try {
    return await openCachedMcapReader({ readable, decompressHandlers, chunkCache });
  } catch (err: unknown) {
    const head = new Uint8Array(await file.slice(0, MCAP_MAGIC.length).arrayBuffer());
    if (!MCAP_MAGIC.every((byte, i) => head[i] === byte)) {
      throw err;
    }
  }
  if (file.size > MAX_SCAN_BYTES) {
    return undefined;
  }
  const scanner = new McapRecoveryScanner(decompressHandlers);
  try {
    while (await scanner.scan(readable, SCAN_STEP_BYTES)) {
      await new Promise((resolve) => setTimeout(resolve));
    }
  } catch (err: unknown) {
    if (scanner.offset === 0n && (await isCutOffInHeader(file))) {
      return undefined;
    }
    throw err; // e.g. the file can't be read right now
  }
  return scanner.recoveredChunkCount() > 0
    ? (await scanner.openLiveReader(readable, decompressHandlers, chunkCache)).reader
    : undefined;
}
