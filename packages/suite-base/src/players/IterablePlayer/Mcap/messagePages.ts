// SPDX-License-Identifier: MPL-2.0

/**
 * What a server that reads the recording itself sends instead of whole chunks: only the messages of
 * the topics asked for, a page at a time. Used by the VS Code extension for recordings on another
 * machine (vscode-extension/messages.ts), where every byte crosses the network.
 */

export type MessagePageRequest = {
  topics: readonly string[];
  /** Inclusive log times in nanoseconds, as decimal strings (JSON has no bigint) */
  startingAt?: string;
  endingAt?: string;
  reverse?: boolean;
  /** Messages at the first log time that an earlier page already had */
  skip: number;
  /** The page ends once it holds this many bytes or messages; it has at least one message */
  maxBytes: number;
  maxMessages?: number;
};

export type PagedMessage = {
  type: "Message";
  channelId: number;
  sequence: number;
  logTime: bigint;
  publishTime: bigint;
  data: Uint8Array;
  recordOffset: string;
};

// chunk offset (8), offset in the chunk (4), channel (2), sequence (4), log and publish time (16),
// data length (4)
const HEADER_BYTES = 38;

type MessagePage = {
  messages: PagedMessage[];
  /** The read ends with this page */
  done: boolean;
};

export function encodeMessagePage({ messages, done }: MessagePage): Uint8Array {
  const size = messages.reduce((sum, { data }) => sum + HEADER_BYTES + data.byteLength, 1);
  const page = new Uint8Array(size);
  const view = new DataView(page.buffer);
  view.setUint8(0, done ? 1 : 0);
  let at = 1;
  for (const { channelId, sequence, logTime, publishTime, data, recordOffset } of messages) {
    const [chunk, offset] = recordOffset.split(":");
    view.setBigUint64(at, BigInt(chunk!), true);
    view.setUint32(at + 8, Number(offset), true);
    view.setUint16(at + 12, channelId, true);
    view.setUint32(at + 14, sequence, true);
    view.setBigUint64(at + 18, logTime, true);
    view.setBigUint64(at + 26, publishTime, true);
    view.setUint32(at + 34, data.byteLength, true);
    page.set(data, at + HEADER_BYTES);
    at += HEADER_BYTES + data.byteLength;
  }
  return page;
}

export function decodeMessagePage(page: Uint8Array): MessagePage {
  const view = new DataView(page.buffer, page.byteOffset, page.byteLength);
  const messages: PagedMessage[] = [];
  for (let at = 1; at < page.byteLength; ) {
    const end = at + HEADER_BYTES + view.getUint32(at + 34, true);
    if (end > page.byteLength) {
      throw new Error("The server sent an incomplete page of messages");
    }
    messages.push({
      type: "Message",
      recordOffset: `${view.getBigUint64(at, true)}:${view.getUint32(at + 8, true)}`,
      channelId: view.getUint16(at + 12, true),
      sequence: view.getUint32(at + 14, true),
      logTime: view.getBigUint64(at + 18, true),
      publishTime: view.getBigUint64(at + 26, true),
      // A copy: one kept message must not keep the whole page in memory
      data: page.slice(at + HEADER_BYTES, end),
    });
    at = end;
  }
  return { messages, done: view.getUint8(0) === 1 };
}

// The first page is small, so the first message arrives early; later ones save round trips
const FIRST_PAGE_BYTES = 256 * 1024;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;

/**
 * Reads messages through `fetchPage`, always with the next page on its way. In order of log time,
 * like McapIndexedReader.readMessages.
 */
export async function* readMessagePages(
  args: {
    topics: readonly string[];
    startingAt?: bigint;
    endingAt?: bigint;
    reverse?: boolean;
    /** Only the first message is needed, e.g. a topic's latest one before a seek */
    single?: boolean;
  },
  fetchPage: (request: MessagePageRequest, signal: AbortSignal) => Promise<Uint8Array>,
): AsyncGenerator<PagedMessage, void, void> {
  const request = (from: { time?: bigint; skip: number }, maxBytes: number): MessagePageRequest => {
    const startingAt = args.reverse === true ? args.startingAt : (from.time ?? args.startingAt);
    const endingAt = args.reverse === true ? (from.time ?? args.endingAt) : args.endingAt;
    return {
      topics: args.topics,
      startingAt: startingAt?.toString(),
      endingAt: endingAt?.toString(),
      reverse: args.reverse,
      skip: from.skip,
      maxBytes,
      maxMessages: args.single === true ? 1 : undefined,
    };
  };
  const stopped = new AbortController();
  const from: { time?: bigint; skip: number } = { skip: 0 };
  let maxBytes = FIRST_PAGE_BYTES;
  let next: Promise<Uint8Array> | undefined = fetchPage(request(from, maxBytes), stopped.signal);
  try {
    while (next) {
      const { messages, done } = decodeMessagePage(await next);
      next = undefined;
      for (const { logTime } of messages) {
        from.skip = logTime === from.time ? from.skip + 1 : 1;
        from.time = logTime;
      }
      if (!done) {
        if (messages.length === 0) {
          throw new Error("The server sent an empty page of messages");
        }
        if (args.single !== true) {
          maxBytes = Math.min(maxBytes * 4, MAX_PAGE_BYTES);
          next = fetchPage(request(from, maxBytes), stopped.signal);
          // Its error is thrown when its turn comes, or never if the reader stops before
          next.catch(() => {});
        }
      }
      yield* messages;
      if (!done && !next) {
        next = fetchPage(request(from, maxBytes), stopped.signal);
      }
    }
  } finally {
    // The reader may stop with a page still on its way
    stopped.abort();
  }
}
