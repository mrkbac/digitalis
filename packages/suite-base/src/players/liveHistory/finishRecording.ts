// SPDX-License-Identifier: MPL-2.0

import {
  BlobReadable,
  ChunkCache,
  MCAP_MAGIC,
  McapRecoveryScanner,
  Opcode,
  type McapTypes,
  checkChunk,
  openCachedMcapReader,
} from "@digitalis/mcap-core";
import { loadDecompressHandlers } from "@digitalis/mcap-support";

/**
 * More than this behind the last complete record is not taken for the start of one that was cut off
 * while it was written.
 */
const MAX_CUT_OFF_BYTES = 1024n * 1024n;
/** A longer record than this is a damaged length, not one the recorder was writing. */
const MAX_RECORD_BYTES = 256n * 1024n * 1024n;

/** What follows the last chunk in a finished file; none of them hold messages. */
const ENDING_OPCODES: ReadonlySet<number> = new Set([
  Opcode.DATA_END,
  Opcode.SCHEMA,
  Opcode.CHANNEL,
  Opcode.STATISTICS,
  Opcode.CHUNK_INDEX,
  Opcode.ATTACHMENT_INDEX,
  Opcode.METADATA_INDEX,
  Opcode.SUMMARY_OFFSET,
  Opcode.FOOTER,
]);

/**
 * Whether the length of a chunk or message index agrees with the length of the records inside it,
 * as far as that was written. A damaged length could reach over intact records.
 */
function hasMatchingLength(view: DataView, at: number, opcode: number, length: bigint): boolean {
  const start = at + 9;
  if (opcode === Opcode.MESSAGE_INDEX) {
    const recordsAt = start + 6; // behind the channel id and the records' length
    return (
      recordsAt > view.byteLength || length === 6n + BigInt(view.getUint32(recordsAt - 4, true))
    );
  }
  const compressionAt = start + 32; // behind the times, the size, the CRC and the name's length
  if (compressionAt > view.byteLength) {
    return true;
  }
  const recordsAt = compressionAt + view.getUint32(compressionAt - 4, true) + 8;
  return (
    recordsAt > view.byteLength ||
    length === BigInt(recordsAt - start) + view.getBigUint64(recordsAt - 8, true)
  );
}

/**
 * Whether what is behind the last complete record of the data can go: the start of one record, a
 * cut-off summary, or zeros (space reserved for a write that never came). Anything else could be
 * hiding intact records.
 */
function isCutOffEnd(tail: Uint8Array): boolean {
  if (tail.every((byte) => byte === 0)) {
    return true;
  }
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let at = 0; at < tail.byteLength;) {
    const opcode = tail[at]!;
    const isDataRecord = opcode === Opcode.CHUNK || opcode === Opcode.MESSAGE_INDEX;
    if (at === 0 ? !isDataRecord && opcode !== Opcode.DATA_END : !ENDING_OPCODES.has(opcode)) {
      return false;
    }
    if (at + 9 > tail.byteLength) {
      return true;
    }
    const length = view.getBigUint64(at + 1, true);
    if (length > MAX_RECORD_BYTES || (opcode === Opcode.DATA_END && length !== 4n)) {
      return false;
    }
    if (isDataRecord && !hasMatchingLength(view, at, opcode, length)) {
      return false;
    }
    at += 9 + Number(length);
    if (opcode === Opcode.FOOTER) {
      return tail.byteLength - at < MCAP_MAGIC.length; // the closing magic was cut off
    }
  }
  return true;
}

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
  const { corruptRecords, skippedMessages } = scanner.losses();
  if (
    scanner.recoveredChunkCount() === 0 ||
    corruptRecords > 0 ||
    skippedMessages > 0 ||
    scanner.conflicts.length > 0 ||
    BigInt(file.size) - scanner.offset > MAX_CUT_OFF_BYTES
  ) {
    return false;
  }

  const offset = Number(scanner.offset);
  if (!isCutOffEnd(new Uint8Array(await file.slice(offset).arrayBuffer()))) {
    return false;
  }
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
