// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";

import { MessageEvent, TopicSelection } from "@digitalis/suite-base/players/types";
import InitializationSourceBuilder from "@digitalis/suite-base/testing/builders/InitializationSourceBuilder";

import { IIterableSource, Initialization } from "../IIterableSource";
import type { McapIterableSource } from "../Mcap/McapIterableSource";
import { MultiIterableSource } from "./MultiIterableSource";

type Log = { topic: string; sec: number; from: string };

const at = (sec: number): Time => ({ sec, nsec: 0 });

function fileSource(
  logs: readonly Log[],
  waitForUpdate?: () => Promise<Initialization | undefined>,
) {
  const events = logs.map(({ topic, sec, from }): MessageEvent<Uint8Array> => ({
    topic,
    receiveTime: at(sec),
    message: new TextEncoder().encode(from),
    schemaName: "Schema",
    sizeInBytes: 1,
  }));
  const start = at(Math.min(...logs.map(({ sec }) => sec)));
  const end = at(Math.max(...logs.map(({ sec }) => sec)));
  const topics = [...new Set(logs.map(({ topic }) => topic))];
  const source: IIterableSource<Uint8Array> = {
    initialize: async () =>
      InitializationSourceBuilder.initialization({
        start,
        end,
        alerts: [],
        topics: topics.map((name) => ({ name, schemaName: "Schema" })),
        topicStats: new Map(
          topics.map((name) => [
            name,
            { numMessages: logs.filter((l) => l.topic === name).length },
          ]),
        ),
        publishersByTopic: new Map(topics.map((name) => [name, new Set(["1"])])),
        recordingFiles: [
          {
            library: "",
            channels: topics.map((topic, id) => ({
              id,
              topic,
              messageEncoding: "json",
              metadata: {},
            })),
            schemaCount: 1,
            compression: [],
            attachments: [],
          },
        ],
      }),
    async *messageIterator(args) {
      for (const msgEvent of events) {
        const { sec } = msgEvent.receiveTime;
        if (
          args.topics.has(msgEvent.topic) &&
          sec >= (args.start?.sec ?? 0) &&
          sec <= (args.end?.sec ?? Infinity)
        ) {
          yield { type: "message-event", msgEvent };
        }
      }
    },
    getBackfillMessages: async ({ topics: wanted, time }) =>
      [...wanted.keys()].flatMap(
        (topic) => events.findLast((e) => e.topic === topic && e.receiveTime.sec <= time.sec) ?? [],
      ),
    getStart: () => start,
    getEnd: () => end,
    ...(waitForUpdate && { waitForUpdate }),
  };
  return source;
}

async function open(
  files: IIterableSource<Uint8Array>[],
  hiddenTopics?: string[][],
  compare?: string[],
) {
  const remaining = [...files];
  const SourceConstructor = vi.fn(function () {
    return remaining.shift();
  }) as unknown as typeof McapIterableSource;
  const source = new MultiIterableSource(
    { type: "files", files: files.map(() => new Blob()), hiddenTopics, compare },
    SourceConstructor,
  );
  return { source, init: await source.initialize() };
}

const select = (...topics: string[]): TopicSelection =>
  new Map(topics.map((topic) => [topic, { topic }]));

const show = ({ topic, receiveTime, message }: MessageEvent<Uint8Array>) =>
  `${topic} ${new TextDecoder().decode(message)} @${receiveTime.sec}`;

async function read(
  source: MultiIterableSource,
  topics: TopicSelection,
  range: { start?: Time; end?: Time } = {},
) {
  const seen: string[] = [];
  for await (const result of source.messageIterator({ topics, ...range })) {
    if (result.type === "message-event") {
      seen.push(show(result.msgEvent));
    }
  }
  return seen;
}

const recording = () =>
  fileSource([
    { topic: "/tf_static", sec: 10, from: "wrong" },
    { topic: "/imu", sec: 11, from: "recording" },
    { topic: "/imu", sec: 20, from: "recording" },
  ]);
const correction = (sec: number) => fileSource([{ topic: "/tf_static", sec, from: "fixed" }]);

describe("files opened together", () => {
  it("reads a topic only from the files it isn't hidden in", async () => {
    const other = fileSource([
      { topic: "/imu", sec: 12, from: "other" },
      { topic: "/gps", sec: 13, from: "other" },
    ]);
    const { source, init } = await open([recording(), other], [["/imu"], ["/gps"]]);

    expect(init.topics.map(({ name }) => name).sort()).toEqual(["/imu", "/tf_static"]);
    expect(init.topicStats.get("/imu")?.numMessages).toBe(1);
    // Still listed in the files, so the choice can be changed again
    expect(init.recordingFiles?.map((file) => file.hiddenTopics)).toEqual([["/imu"], ["/gps"]]);
    expect(init.recordingFiles?.[0]?.channels.map(({ topic }) => topic)).toContain("/imu");

    expect(await read(source, select("/imu", "/gps", "/tf_static"))).toEqual([
      "/tf_static wrong @10",
      "/imu other @12",
    ]);
    const backfill = await source.getBackfillMessages({ topics: select("/imu"), time: at(20) });
    expect(backfill.map(show)).toEqual(["/imu other @12"]);
  });

  it.each([5, 15, 9999])(
    "applies a file of static transforms logged at %i s from the start of the recording",
    async (sec) => {
      const { source, init } = await open([recording(), correction(sec)], [["/tf_static"], []]);

      expect([init.start, init.end]).toEqual([at(10), at(20)]);
      expect(init.recordingFiles?.map((file) => file.appliesFromStart)).toEqual([undefined, true]);
      expect(await read(source, select("/tf_static", "/imu"))).toEqual([
        "/tf_static fixed @10",
        "/imu recording @11",
        "/imu recording @20",
      ]);
      expect(await read(source, select("/tf_static"), { start: at(11), end: at(20) })).toEqual([]);
      const messages = await source.getBackfillMessages({
        topics: select("/tf_static"),
        time: at(14),
      });
      expect(messages.map(show)).toEqual(["/tf_static fixed @10"]);
      expect(messages[0]?.recordedTime).toEqual(at(sec));
    },
  );

  it("doesn't place static transforms by a file without messages", async () => {
    const empty: IIterableSource<Uint8Array> = {
      ...fileSource([{ topic: "/imu", sec: 0, from: "" }]),
      initialize: async () =>
        InitializationSourceBuilder.initialization({
          start: at(0),
          end: at(0),
          topics: [{ name: "/imu", schemaName: "Schema" }],
          topicStats: new Map(),
        }),
      async *messageIterator() {},
    };

    const { source, init } = await open([recording(), correction(5), empty], [["/tf_static"]]);

    expect(init.start).toEqual(at(10));
    expect(await read(source, select("/tf_static"), { start: init.start, end: init.end })).toEqual([
      "/tf_static fixed @10",
    ]);
  });

  it("lets a static transform logged within the recording override the one before it", async () => {
    const { source, init } = await open([recording(), correction(15)]);

    expect(init.recordingFiles?.[1]?.appliesFromStart).toBeUndefined();
    expect(await read(source, select("/tf_static"))).toEqual([
      "/tf_static wrong @10",
      "/tf_static fixed @15",
    ]);
    const messages = await source.getBackfillMessages({
      topics: select("/tf_static"),
      time: at(18),
    });
    expect(messages.map(show)).toEqual(["/tf_static fixed @15"]);
  });

  it("keeps the recording's range next to static transforms logged after it", async () => {
    const { init } = await open([recording(), correction(9999)]);

    expect([init.start, init.end]).toEqual([at(10), at(20)]);
    expect(init.recordingFiles?.[1]?.appliesFromStart).toBe(true);
    // The recording reports only counts, so the time of the last of all messages isn't known
    expect(init.topicStats.get("/tf_static")).toEqual({ numMessages: 2 });
  });

  it("keeps the log time of static transforms moved to the start in a comparison", async () => {
    const { source } = await open([recording(), correction(9999), recording()], undefined, [
      "a",
      "a",
      "b",
    ]);
    const recorded: (Time | undefined)[] = [];
    for await (const result of source.messageIterator({ topics: select("/a/tf_static") })) {
      if (result.type === "message-event") {
        recorded.push(result.msgEvent.recordedTime);
      }
    }
    expect(recorded).toEqual([at(10), at(9999)]);
  });

  it("doesn't move static transforms to the start of a file without messages", async () => {
    const empty = fileSource([]);
    const initialize = async () =>
      InitializationSourceBuilder.initialization({
        start: at(0),
        end: at(0),
        topics: [],
        topicStats: new Map(),
      });
    const { source } = await open([
      recording(),
      correction(9999),
      { ...empty, initialize, getStart: () => at(0), getEnd: () => at(0) },
    ]);

    expect(await read(source, select("/tf_static"))).toContain("/tf_static fixed @10");
  });

  it("reads everything again when a file moved to the start has grown", async () => {
    const growing = await correction(9999).initialize();
    const updates = [{ ...growing, updatedRanges: [{ start: at(9999), end: at(9999) }] }];
    const { source, init } = await open([
      recording(),
      fileSource([{ topic: "/tf_static", sec: 9999, from: "fixed" }], async () => updates.shift()),
    ]);
    expect(init.recordingFiles?.[1]?.appliesFromStart).toBe(true);

    const update = await source.waitForUpdate();
    expect(update?.end).toEqual(at(20));
    expect(update?.updatedRanges).toBeUndefined();
  });

  it("keeps the times when every file holds only static transforms", async () => {
    const { source, init } = await open([correction(5), correction(9)]);

    expect([init.start, init.end]).toEqual([at(5), at(9)]);
    expect(await read(source, select("/tf_static"))).toEqual([
      "/tf_static fixed @5",
      "/tf_static fixed @9",
    ]);
  });

  it("no longer moves a file that turns out to hold more than static transforms", async () => {
    const grown = fileSource([
      { topic: "/tf_static", sec: 15, from: "other" },
      { topic: "/gps", sec: 30, from: "other" },
    ]);
    const updates = [await grown.initialize()];
    const growing = fileSource([{ topic: "/tf_static", sec: 15, from: "other" }], async () =>
      updates.shift(),
    );
    const { source, init } = await open([recording(), growing]);
    expect(init.end).toEqual(at(20));

    const update = await source.waitForUpdate();
    expect(update?.end).toEqual(at(30));
    // Messages moved, so everything must be read again
    expect(update?.updatedRanges).toBeUndefined();
    expect(await read(source, select("/tf_static"))).toEqual([
      "/tf_static wrong @10",
      "/tf_static other @15",
    ]);
  });
});
