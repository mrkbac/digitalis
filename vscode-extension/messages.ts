// SPDX-License-Identifier: MPL-2.0

import fs from "node:fs/promises";
import { zstdDecompressSync } from "node:zlib";

import { ChunkCache, type McapTypes, openCachedMcapReader } from "@digitalis/mcap-core";

import {
  encodeMessagePage,
  type MessagePageRequest,
  type PagedMessage,
} from "../packages/suite-base/src/players/IterablePlayer/Mcap/messagePages";

// A page ends after this time, so rare topics in a large recording still show progress
const PAGE_TIME_MS = 300;

/** Reads messages of an MCAP file for the app, see messagePages.ts. Keeps the index in memory. */
export async function openMessages(
  file: string,
  loadLz4: () => Promise<(data: Uint8Array, size: number) => Uint8Array>,
): Promise<{
  /** Ends early once `isAborted`, when nobody waits for the page anymore */
  page: (request: MessagePageRequest, isAborted?: () => boolean) => Promise<Uint8Array>;
  close: () => Promise<void>;
}> {
  const handle = await fs.open(file, "r");
  try {
    const lz4 = await loadLz4();
    const chunkCache = new ChunkCache();
    const { size } = await handle.stat({ bigint: true });
    const reader = await openCachedMcapReader({
      readable: {
        size: async () => size,
        read: async (offset, length) => {
          const data = new Uint8Array(Number(length));
          const { bytesRead } = await handle.read(data, 0, data.byteLength, Number(offset));
          if (bytesRead !== data.byteLength) {
            throw new Error(`The recording ends before byte ${offset + length}`);
          }
          return data;
        },
      },
      decompressHandlers: {
        lz4: (data, decompressedSize) => lz4(data, Number(decompressedSize)),
        zstd: (data) => zstdDecompressSync(data),
      } satisfies McapTypes.DecompressHandlers,
      chunkCache,
    });
    return {
      page: async (
        { topics, startingAt, endingAt, reverse, skip, maxBytes, maxMessages },
        isAborted = () => false,
      ) => {
        const messages: PagedMessage[] = [];
        const deadline = Date.now() + PAGE_TIME_MS;
        let bytes = 0;
        let toSkip = skip;
        for await (const message of reader.readMessages({
          topics,
          startingAt: startingAt == undefined ? undefined : BigInt(startingAt),
          endingAt: endingAt == undefined ? undefined : BigInt(endingAt),
          reverse,
          validateCrcs: false,
          includeRecordOffsets: true,
        })) {
          if (isAborted()) {
            break;
          }
          if (toSkip > 0) {
            toSkip--;
            continue;
          }
          messages.push(message as PagedMessage);
          bytes += message.data.byteLength;
          if (
            bytes >= maxBytes ||
            messages.length === maxMessages ||
            // Not the clock for every message: a page can hold a hundred thousand
            (messages.length % 64 === 0 && Date.now() > deadline)
          ) {
            return encodeMessagePage({ messages, done: false });
          }
        }
        return encodeMessagePage({ messages, done: true });
      },
      close: async () => {
        chunkCache.clear();
        await handle.close();
      },
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
