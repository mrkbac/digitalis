// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import { MessagePipelineContext } from "@lichtblick/suite-base/components/MessagePipeline";
import {
  BUCKET_COUNT,
  TopicInspection,
} from "@lichtblick/suite-base/panels/DataSourceInfo/inspection";
import { PLAYER_CAPABILITIES } from "@lichtblick/suite-base/players/constants";

import { createHealthTool, describeHealth } from "./healthTool";

const start = fromSec(100);
const end = fromSec(148); // one bucket per second

function topic(perBucket: (i: number) => number, extra: Partial<TopicInspection> = {}) {
  const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) => perBucket(i));
  return {
    count: buckets.reduce((a, b) => a + b, 0),
    bytes: 0,
    estimatedBytes: false,
    buckets,
    first: fromSec(100),
    last: fromSec(148),
    timing: {
      medianHz: 10,
      medianIntervalNs: 1e8,
      medianEstimated: false,
      jitterNs: 1e6,
      duplicateTimestamps: 0,
    },
    largestIntervals: [],
    ...extra,
  } satisfies TopicInspection;
}

describe("describeHealth", () => {
  it("lists each topic's bytes and the total", () => {
    const text = describeHealth(
      new Map([
        ["/a", topic(() => 10, { bytes: 4800 })],
        ["/b", topic(() => 10, { bytes: 1024, estimatedBytes: true })],
      ]),
      start,
      end,
    );
    expect(text).toContain("Messages take 5.7 KiB uncompressed (some sizes estimated");
    expect(text).toContain("/a | 480 | 10 | 4.7 KiB | 10 Bytes");
  });

  it("says so when nothing stands out", () => {
    const text = describeHealth(new Map([["/a", topic(() => 10)]]), start, end);
    expect(text).toContain("No timing problems found.");
  });

  it("finds silent topics, late starts, gaps and rate drops, with time links", () => {
    const text = describeHealth(
      new Map([
        ["/silent", topic(() => 0, { count: 0, first: undefined, last: undefined })],
        ["/late", topic((i) => (i < 10 ? 0 : 10), { first: fromSec(110) })],
        [
          "/gappy",
          topic(() => 10, {
            largestIntervals: [{ start: fromSec(120), nanoseconds: 2_000_000_000n }],
          }),
        ],
        ["/drop", topic((i) => (i >= 20 && i < 25 ? 2 : 10))],
      ]),
      start,
      end,
    );
    expect(text).toContain("/silent: no messages");
    expect(text).toContain("/late: first message at [10 s](#t=10)");
    expect(text).toContain("/gappy: 2 s gap after [20 s](#t=20)");
    expect(text).toContain("/drop: 2 Hz from [20 s](#t=20) to [25 s](#t=25)");
    expect(text).not.toContain("/late: 0 Hz");
  });

  it("doesn't flag a topic sent once, like static data", () => {
    const once = topic((i) => (i === 0 ? 1 : 0), {
      count: 1,
      last: fromSec(100),
      timing: undefined,
    });
    expect(describeHealth(new Map([["/static", once]]), start, end)).toContain(
      "No timing problems found.",
    );
  });

  it("reports duplicate timestamps on a topic with no interval", () => {
    const stuck = topic(() => 10, {
      timing: {
        medianHz: undefined,
        medianIntervalNs: undefined,
        medianEstimated: false,
        jitterNs: 0,
        duplicateTimestamps: 479,
      },
    });
    expect(describeHealth(new Map([["/stuck", stuck]]), start, end)).toContain(
      "/stuck: 479 messages share a timestamp",
    );
  });
});

describe("check_recording on a live source", () => {
  it("reads the kept history, and says that's all it covers", async () => {
    const getBatchIterator = vi.fn((_topic: string, options?: { liveHistory?: boolean }) =>
      options?.liveHistory === true
        ? (async function* () {
            yield {
              type: "message-event" as const,
              msgEvent: { topic: "/a", receiveTime: start, message: {}, sizeInBytes: 10 },
            };
          })()
        : undefined,
    );
    const ctx = {
      playerState: {
        capabilities: [PLAYER_CAPABILITIES.playbackControl, PLAYER_CAPABILITIES.liveHistory],
        activeData: { startTime: start, endTime: end },
      },
      sortedTopics: [{ name: "/a" }],
      getBatchIterator,
    } as unknown as MessagePipelineContext;
    const text = await createHealthTool(() => ctx).run({}, new AbortController().signal);
    expect(text).toContain("Live: this covers only the history kept so far");
    expect(text).toContain("/a | 1 |");
  });

  it("says so when a live source keeps no history", async () => {
    const ctx = {
      playerState: { capabilities: [], activeData: { startTime: start, endTime: end } },
      sortedTopics: [{ name: "/a" }],
      getBatchIterator: () => undefined,
    } as unknown as MessagePipelineContext;
    await expect(createHealthTool(() => ctx).run({}, new AbortController().signal)).rejects.toThrow(
      "keeps no history",
    );
  });
});
