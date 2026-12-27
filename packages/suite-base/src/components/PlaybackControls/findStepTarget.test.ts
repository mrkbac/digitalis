// SPDX-License-Identifier: MPL-2.0

import { Time, compare, fromMillis, toMillis } from "@foxglove/rostime";

import type { NavigationReads } from "@digitalis/suite-base/components/TopicList/topicNavigationReads";

import { findStepTarget } from "./findStepTarget";

/** Steps on a topic with messages at `messagesMs` in a recording of 100 s */
async function stepFrom(
  fromMs: number,
  direction: "forward" | "backward",
  messagesMs: readonly number[],
) {
  let read = 0;
  const reads: NavigationReads = {
    iterateTimes: (topic, range) =>
      (async function* () {
        for (const receiveTime of messagesMs.map((ms) => fromMillis(ms))) {
          if (
            (range?.start && compare(receiveTime, range.start) < 0) ||
            (range?.end && compare(receiveTime, range.end) > 0)
          ) {
            continue;
          }
          read++;
          yield {
            type: "message-event" as const,
            msgEvent: { topic, receiveTime, schemaName: "", message: {}, sizeInBytes: 0 },
          };
        }
      })(),
    getMessageAtTime: async () => undefined,
    hasIndexedBackfill: false,
    isRecorded: () => true,
  };
  const target: Time | undefined = await findStepTarget({
    reads,
    signal: new AbortController().signal,
    topic: "/camera",
    from: fromMillis(fromMs),
    direction,
    start: fromMillis(0),
    end: fromMillis(100_000),
    stats: { numMessages: messagesMs.length },
  });
  return { ms: target && toMillis(target), read };
}

describe("findStepTarget", () => {
  const frames = Array.from({ length: 1000 }, (_unused, i) => i * 100);

  it("steps to the next message and reads no further", async () => {
    expect(await stepFrom(500, "forward", frames)).toEqual({ ms: 600, read: 2 });
    expect(await stepFrom(530, "forward", frames)).toEqual({ ms: 600, read: 1 });
  });

  it("takes messages with the same time as one step, and gets past them both ways", async () => {
    const messages = [100, 200, 200, 200, 300];
    expect((await stepFrom(100, "forward", messages)).ms).toBe(200);
    expect((await stepFrom(200, "forward", messages)).ms).toBe(300);
    expect((await stepFrom(300, "backward", messages)).ms).toBe(200);
    expect((await stepFrom(200, "backward", messages)).ms).toBe(100);
  });

  it("steps back to the message before the shown one, also from between two", async () => {
    expect((await stepFrom(500, "backward", frames)).ms).toBe(400);
    // 500 is shown: going to its time would change nothing on screen
    expect((await stepFrom(530, "backward", frames)).ms).toBe(400);
  });

  it("steps back to the shown message's own time if that is a while ago", async () => {
    expect((await stepFrom(60_000, "backward", [5000, 20_000])).ms).toBe(20_000);
    expect((await stepFrom(20_000, "backward", [5000, 20_000])).ms).toBe(5000);
  });

  it("finds nothing past the first and last message", async () => {
    expect((await stepFrom(300, "forward", [100, 200, 300])).ms).toBeUndefined();
    expect((await stepFrom(100, "backward", [100, 200, 300])).ms).toBeUndefined();
    expect((await stepFrom(50, "backward", [100, 200, 300])).ms).toBeUndefined();
    expect((await stepFrom(150, "backward", [100, 200, 300])).ms).toBe(100);
  });

  it("does not read a long recording for a step back", async () => {
    expect((await stepFrom(90_000, "backward", frames)).read).toBeLessThan(15);
  });
});
