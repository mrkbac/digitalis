// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { MessageDefinition } from "@foxglove/message-definition";
import { ROS2_TO_DEFINITIONS, type TopicDefinition } from "@foxglove/rosbag2";
import { stringify } from "@foxglove/rosmsg";
import { Time, add as addTime, compare, toNanoSec } from "@foxglove/rostime";

import { MessageEvent } from "@digitalis/suite";
import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { PlayerAlert, TopicStats } from "@digitalis/suite-base/players/types";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { basicDatatypes } from "@digitalis/suite-base/util/basicDatatypes";

import {
  GetBackfillMessagesArgs,
  ISerializedIterableSource,
  Initialization,
  IteratorResult,
  MessageIteratorArgs,
  TopicWithDecodingInfo,
} from "../IIterableSource";
import { RemoteFile } from "./RemoteFile";
import { SqliteRosDb3 } from "./SqliteRosDb3";
import { mergeSequentialIterators } from "../shared/utils/mergeSequentialIterators";

/** Rows of any topic a backfill page scans: bounds the synchronous SQLite work between yields */
const BACKFILL_PAGE_ROWS = 4096;
/** Fewer for a remote file, where each row can be a download */
const REMOTE_BACKFILL_PAGE_ROWS = 32;
/** How long a backfill searches each remote file for topics that were last sent long before the seek */
const REMOTE_BACKFILL_MS = 3000;

/** Lets the worker take a superseding seek's abort message: SQLite reads synchronously */
async function yieldToWorker(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function dataTypeToFullName(dataType: string): string {
  const parts = dataType.split("/");
  if (parts.length === 2) {
    return `${parts[0]!}/msg/${parts[1]!}`;
  }
  return dataType;
}

/** A topic's last message up to `through`, or that there is none */
type LastMessage = { through: bigint; message: MessageEvent<Uint8Array> | undefined };

type BagFile = {
  db: SqliteRosDb3;
  isRemote: boolean;
  topics: ReadonlySet<string>;
  lastMessages: Map<string, LastMessage>;
  /** Undefined for a file without messages: the last one of a split recording can be empty */
  start: Time | undefined;
  end: Time | undefined;
};

export class RosDb3IterableSource implements ISerializedIterableSource {
  #files: (File | RemoteFile)[];
  /** The opened files; undefined until initialized and after terminate() */
  #dbs?: BagFile[];
  #start: Time = { sec: 0, nsec: 0 };
  #end: Time = { sec: 0, nsec: 0 };
  #textEncoder = new TextEncoder();

  public readonly sourceType = "serialized";

  public constructor(files: (File | RemoteFile)[]) {
    this.#files = files;
  }

  public async initialize(): Promise<Initialization> {
    const dbs = this.#files.map((file) => new SqliteRosDb3(file));
    try {
      for (const db of dbs) {
        await db.open();
      }
      return await this.#initializeFiles(dbs);
    } catch (error) {
      for (const db of dbs) {
        await db.close();
      }
      throw this.#causeOf(error);
    }
  }

  /** SQLite only says "disk I/O error" when a remote file couldn't be read. */
  #causeOf(error: unknown): unknown {
    if (!(error instanceof Error) || !error.message.includes("SQLITE_IOERR")) {
      return error;
    }
    const files = this.#files.filter((file) => file instanceof RemoteFile);
    return files.find((file) => file.error)?.error ?? error;
  }

  async #initializeFiles(dbs: SqliteRosDb3[]): Promise<Initialization> {
    let start: Time | undefined;
    let end: Time | undefined;
    // From all files: one written later can have topics that the first one doesn't know yet
    const topicDefs = new Map<string, TopicDefinition>();
    // Per file, so a backfill skips files without the topics it looks for
    const messageCounts = new Map<string, number>();
    const databases: BagFile[] = [];
    let isCounted = true;
    for (const [i, db] of dbs.entries()) {
      const metadataCounts = await db.embeddedMessageCounts();
      // Counting reads the whole file, which would download it
      const scannedCounts =
        metadataCounts || this.#files[i] instanceof RemoteFile
          ? undefined
          : await db.messageCounts();
      const counts = metadataCounts ?? scannedCounts ?? new Map<string, number>();
      isCounted &&= metadataCounts != undefined || scannedCounts != undefined;
      // Embedded metadata can be stale. Only scanning the messages table proves a topic is empty.
      const fileTopics = await db.readTopics();
      const names = scannedCounts ? scannedCounts.keys() : fileTopics.map((topic) => topic.name);
      const [fileStart, fileEnd] = (await db.timeRange()) ?? [];
      databases.push({
        db,
        isRemote: this.#files[i] instanceof RemoteFile,
        topics: new Set(names),
        lastMessages: new Map(),
        start: fileStart,
        end: fileEnd,
      });
      for (const topic of fileTopics) {
        if (!topicDefs.has(topic.name)) {
          topicDefs.set(topic.name, topic);
        }
      }
      if (fileStart && fileEnd) {
        start = start && compare(start, fileStart) <= 0 ? start : fileStart;
        end = end && compare(end, fileEnd) >= 0 ? end : fileEnd;
      }
      for (const [topic, count] of counts) {
        messageCounts.set(topic, (messageCounts.get(topic) ?? 0) + count);
      }
    }
    if (!start || !end) {
      throw new Error("Bag contains no messages");
    }

    const alerts: PlayerAlert[] = [];
    const topics: TopicWithDecodingInfo[] = [];
    const topicStats = new Map<string, TopicStats>();
    // ROS 2 .db3 files do not contain message definitions, so we can only support well-known ROS types.
    const datatypes: RosDatatypes = new Map([...ROS2_TO_DEFINITIONS, ...basicDatatypes]);

    for (const topicDef of topicDefs.values()) {
      const numMessages = messageCounts.get(topicDef.name);

      const topic: TopicWithDecodingInfo = {
        name: topicDef.name,
        schemaName: topicDef.type,
        messageEncoding: topicDef.serializationFormat,
      };

      // The count of only some files would be wrong
      if (isCounted && numMessages != undefined) {
        topicStats.set(topicDef.name, { numMessages });
      }

      const parsedMsgdef = ROS2_TO_DEFINITIONS.get(topicDef.type);
      if (parsedMsgdef == undefined) {
        alerts.push({
          severity: "warn",
          message: `Topic "${topicDef.name}" has unsupported datatype "${topicDef.type}"`,
          tip: `ROS 2 .db3 files do not contain message definitions, so only well-known ROS types are supported in ${APP_CONFIG.productName}. As a workaround, you can convert the db3 file to mcap using the mcap CLI.`,
        });
      } else {
        // Create the full gendeps-like message definition so that parseChannel() can parse it.
        const typesToProcess = [parsedMsgdef];
        const typesForMessage: MessageDefinition[] = [];
        const seenTypes = new Set<string>();
        while (typesToProcess.length > 0) {
          const rosType = typesToProcess.shift()!;
          typesForMessage.push(rosType);
          for (const { type, isComplex } of rosType.definitions) {
            const fullTypeName = dataTypeToFullName(type);
            if (isComplex === true && !seenTypes.has(fullTypeName)) {
              const newComplexType = ROS2_TO_DEFINITIONS.get(fullTypeName);
              if (!newComplexType) {
                // Should in theory never happen as these are all well-known types
                throw new Error(
                  `invariant: Subtype ${fullTypeName} of type ${rosType.name} not found.`,
                );
              }
              typesToProcess.push(newComplexType);
              seenTypes.add(fullTypeName);
            }
          }
        }

        const messageDefinition = stringify(typesForMessage);
        topic.schemaData = this.#textEncoder.encode(messageDefinition);
        topic.schemaEncoding = "ros2msg";
        topics.push(topic);
      }
    }

    this.#dbs = databases;
    this.#start = start;
    this.#end = end;

    return {
      topics: Array.from(topics.values()),
      topicStats,
      start,
      end,
      alerts,
      profile: "ros2",
      datatypes,
      publishersByTopic: new Map(),
    };
  }

  public async *messageIterator(
    opt: MessageIteratorArgs,
  ): AsyncIterableIterator<Readonly<IteratorResult<Uint8Array>>> {
    if (this.#dbs == undefined) {
      throw new Error(`Rosbag2DataProvider is not initialized`);
    }
    if (opt.topics.size === 0) {
      return;
    }
    // In time order over all files, whatever order they were selected in
    yield* mergeSequentialIterators<IteratorResult<Uint8Array>>(
      this.#dbs.map((file) => ({
        getStart: () => file.start,
        getEnd: () => file.end,
        messageIterator: () => this.#readFile(file.db, opt),
      })),
      opt,
    );
  }

  async *#readFile(
    db: SqliteRosDb3,
    opt: MessageIteratorArgs,
  ): AsyncIterableIterator<Readonly<IteratorResult<Uint8Array>>> {
    const start = opt.start ?? this.#start;
    const end = opt.end ?? this.#end;

    // Add 1 nsec to the end time because rosbag2 treats the time range as non-inclusive
    // of the exact end time.
    const inclusiveEndTime = addTime(end, { sec: 0, nsec: 1 });
    const messages = db.readMessages({
      startTime: start,
      endTime: inclusiveEndTime,
      topics: Array.from(opt.topics.keys()),
    });
    try {
      for await (const msg of messages) {
        yield {
          type: "message-event",
          msgEvent: {
            topic: msg.topic.name,
            receiveTime: msg.timestamp,
            message: msg.data,
            sizeInBytes: msg.data.byteLength,
            schemaName: msg.topic.type,
          },
        };
      }
    } catch (error) {
      throw this.#causeOf(error);
    }
  }

  public async terminate(): Promise<void> {
    const dbs = this.#dbs ?? [];
    this.#dbs = undefined;
    for (const { db } of dbs) {
      await db.close();
    }
  }

  public async getBackfillMessages({
    topics,
    time,
    abortSignal,
  }: GetBackfillMessagesArgs): Promise<MessageEvent<Uint8Array>[]> {
    if (this.#dbs == undefined) {
      throw new Error(`Rosbag2DataProvider is not initialized`);
    }
    // .db3 files only index time: read back from `time` in pages of rows until every topic has a
    // message or the file's start is reached, yielding between pages even when none matched
    const latest = new Map<string, MessageEvent<Uint8Array>>();
    const seekTimestamp = toNanoSec(time);
    for (const file of this.#dbs) {
      // Per file: a split recording's files may overlap in time
      const requested = [...topics.keys()].filter((topic) => file.topics.has(topic));
      try {
        for (const message of await this.#lastMessages(
          file,
          requested,
          seekTimestamp,
          abortSignal,
        )) {
          const prev = latest.get(message.topic);
          if (!prev || compare(prev.receiveTime, message.receiveTime) <= 0) {
            latest.set(message.topic, message);
          }
        }
      } catch (error) {
        throw this.#causeOf(error);
      }
    }
    return [...latest.values()].sort((a, b) => compare(a.receiveTime, b.receiveTime));
  }

  /** The last message of each topic up to `seekTimestamp`, in one file. */
  async #lastMessages(
    { db, isRemote, lastMessages }: BagFile,
    topics: string[],
    seekTimestamp: bigint,
    abortSignal: AbortSignal | undefined,
  ): Promise<MessageEvent<Uint8Array>[]> {
    // Per file: the last messages of the others are in files that must be read, too
    const deadline = isRemote ? Date.now() + REMOTE_BACKFILL_MS : Infinity;
    const missing = new Set(topics);
    const found = new Map<string, MessageEvent<Uint8Array> | undefined>();
    let next: { timestamp: bigint; id?: bigint } | undefined = { timestamp: seekTimestamp };
    while (next != undefined) {
      const { timestamp } = next;
      // The file is immutable, so what an earlier seek found out is still true. A seek further ahead
      // searches only the newer part.
      for (const topic of missing) {
        const last = lastMessages.get(topic);
        if (
          last &&
          timestamp <= last.through &&
          (!last.message || toNanoSec(last.message.receiveTime) <= timestamp)
        ) {
          missing.delete(topic);
          found.set(topic, last.message);
        }
      }
      if (missing.size === 0) {
        break;
      }
      await yieldToWorker();
      abortSignal?.throwIfAborted();
      if (Date.now() > deadline) {
        break;
      }
      const page = db.backfillPage(
        next,
        [...missing],
        isRemote ? REMOTE_BACKFILL_PAGE_ROWS : BACKFILL_PAGE_ROWS,
      );
      for (const msg of page.found) {
        missing.delete(msg.topic.name);
        found.set(msg.topic.name, {
          topic: msg.topic.name,
          receiveTime: msg.timestamp,
          message: msg.data,
          sizeInBytes: msg.data.byteLength,
          schemaName: msg.topic.type,
        });
      }
      next = page.next;
    }
    if (next == undefined) {
      for (const topic of missing) {
        found.set(topic, undefined);
      }
    }
    for (const [topic, message] of found) {
      const last = lastMessages.get(topic);
      if (last?.message !== message || !last || last.through < seekTimestamp) {
        lastMessages.set(topic, { through: seekTimestamp, message });
      }
    }
    // Copies, because the worker transfers the data away
    return [...found.values()]
      .filter((event) => event != undefined)
      .map((event) => ({ ...event, message: event.message.slice() }));
  }
}
