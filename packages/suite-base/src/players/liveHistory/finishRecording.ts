// SPDX-License-Identifier: MPL-2.0

import {
  BlobReadable,
  ChunkCache,
  MCAP_MAGIC,
  McapRecoveryScanner,
  type McapTypes,
  checkChunk,
  openCachedMcapReader,
} from "@digitalis/mcap-core";
import { loadDecompressHandlers } from "@digitalis/mcap-support";

/**
 * A recording cut off while a record was written ends in a piece of that record, which can't be
 * read. More than this is no such piece: the file is left as it is.
 */
const MAX_CUT_OFF_BYTES = 1024n * 1024n;

/** Whether the file ends the way a finished MCAP does. Reads only its last bytes. */
export async function endsLikeFinishedMcap(file: Blob): Promise<boolean> {
  const tail = new Uint8Array(await file.slice(-MCAP_MAGIC.length).arrayBuffer());
  return (
    file.size > 2 * MCAP_MAGIC.length &&
    tail.length === MCAP_MAGIC.length &&
    MCAP_MAGIC.every((byte, i) => tail[i] === byte)
  );
}

/**
 * Writes the missing summary into an MCAP whose recorder was killed, so it opens and lists like any
 * finished one. The messages stay as they are. The result is checked before anything is written,
 * and replaces the file in one step, so a failure or crash leaves the file as it was. Returns
 * false, without writing, if the file is finished already or has any damage besides its cut-off end.
 */
export async function finishRecording(
  handle: Pick<FileSystemFileHandle, "getFile" | "createWritable">,
): Promise<boolean> {
  const file = await handle.getFile();
  if (await endsLikeFinishedMcap(file)) {
    return false;
  }
  const decompressHandlers = await loadDecompressHandlers();
  const original = new BlobReadable(file);
  const scanner = new McapRecoveryScanner(decompressHandlers);
  await scanner.scan(original);
  const { corruptRecords, skippedMessages, unreadableBytes } = scanner.losses();
  if (
    scanner.recoveredChunkCount() === 0 ||
    corruptRecords > 0 ||
    skippedMessages > 0 ||
    scanner.conflicts.length > 0 ||
    unreadableBytes > MAX_CUT_OFF_BYTES
  ) {
    return false;
  }

  const offset = Number(scanner.offset);
  const end = (await scanner.toFileEnd(original)).slice();
  await verify(
    new BlobReadable(new Blob([file.slice(0, offset), end])),
    decompressHandlers,
    scanner.messageCount,
  );

  // Written to a copy that replaces the file on close()
  const writable = await handle.createWritable({ keepExistingData: true });
  try {
    await writable.truncate(offset);
    await writable.write({ type: "write", position: offset, data: end });
    const current = await handle.getFile();
    if (current.size !== file.size || current.lastModified !== file.lastModified) {
      throw new Error("The recording changed while it was finished");
    }
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
  return true;
}

/** Throws unless a regular indexed read finds every message, in chunks that can be read. */
async function verify(
  readable: McapTypes.IReadable,
  decompressHandlers: McapTypes.DecompressHandlers,
  messageCount: bigint,
): Promise<void> {
  const reader = await openCachedMcapReader({
    readable,
    decompressHandlers,
    chunkCache: new ChunkCache(),
  });
  if (reader.statistics?.messageCount !== messageCount) {
    throw new Error("The new summary doesn't list every message");
  }
  for (const chunk of reader.chunkIndexes) {
    const error = await checkChunk(readable, decompressHandlers, chunk);
    if (error) {
      throw error;
    }
  }
}
