// SPDX-License-Identifier: MPL-2.0

import { MCAP_MAGIC, Opcode } from "./constants.ts";

/**
 * The records a file without messages can have. Each is `fixed` bytes, then `sized` fields that
 * start with their own length (4 bytes).
 */
const EMPTY_FILE_RECORDS: ReadonlyMap<number, { fixed: number; sized: number }> = new Map([
  [Opcode.HEADER, { fixed: 0, sized: 2 }],
  [Opcode.FOOTER, { fixed: 20, sized: 0 }],
  [Opcode.SCHEMA, { fixed: 2, sized: 3 }],
  [Opcode.CHANNEL, { fixed: 4, sized: 3 }],
  [Opcode.STATISTICS, { fixed: 42, sized: 1 }],
  [Opcode.METADATA, { fixed: 0, sized: 2 }],
  [Opcode.METADATA_INDEX, { fixed: 16, sized: 1 }],
  [Opcode.SUMMARY_OFFSET, { fixed: 17, sized: 0 }],
  [Opcode.DATA_END, { fixed: 4, sized: 0 }],
]);

/**
 * Where the record at `offset` ends, or undefined if it is cut off, can only be in a file with
 * messages, or its length doesn't match its fields (it may reach over records with messages).
 */
function emptyFileRecordEnd(view: DataView, offset: number): number | undefined {
  const layout = EMPTY_FILE_RECORDS.get(view.getUint8(offset));
  if (!layout || offset + 9 > view.byteLength) {
    return undefined;
  }
  let end = offset + 9 + layout.fixed;
  for (let i = 0; i < layout.sized; i++) {
    if (end + 4 > view.byteLength) {
      return undefined;
    }
    end += 4 + view.getUint32(end, true);
  }
  const length = view.getBigUint64(offset + 1, true);
  return end <= view.byteLength && length === BigInt(end - offset - 9) ? end : undefined;
}

/**
 * True if an MCAP file holds no message: only its header, e.g. a recording cut off before its first
 * chunk was written. Only small files are read; anything bigger has data. An empty file gets
 * deleted, so anything damaged or unknown counts as data.
 */
export async function isEmptyMcap(file: Blob): Promise<boolean> {
  const MAX_EMPTY_BYTES = 64 * 1024;
  if (file.size > MAX_EMPTY_BYTES) {
    return false;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isMagicAt = (offset: number) => MCAP_MAGIC.every((byte, i) => bytes[offset + i] === byte);
  if (!isMagicAt(0) || bytes[MCAP_MAGIC.length] !== Opcode.HEADER) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = MCAP_MAGIC.length; offset < bytes.length;) {
    // A finished file ends with the magic again
    if (offset + MCAP_MAGIC.length === bytes.length && isMagicAt(offset)) {
      return true;
    }
    const end = emptyFileRecordEnd(view, offset);
    if (end == undefined) {
      return false;
    }
    // Statistics start with the message count
    if (bytes[offset] === Opcode.STATISTICS && view.getBigUint64(offset + 9, true) > 0n) {
      return false;
    }
    offset = end;
  }
  return true;
}
