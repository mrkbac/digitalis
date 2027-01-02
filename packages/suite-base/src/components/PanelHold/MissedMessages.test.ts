// SPDX-License-Identifier: MPL-2.0

import { MessageEvent } from "@digitalis/suite";
import { PlayerState, SubscribePayload } from "@digitalis/suite-base/players/types";

import { MissedMessages } from "./MissedMessages";

const message = (topic: string, sec: number, sizeInBytes = 0): MessageEvent => ({
  topic,
  receiveTime: { sec, nsec: 0 },
  message: {},
  schemaName: "",
  sizeInBytes,
});
const frame = (messages: MessageEvent[], lastSeekTime = 1) =>
  ({ activeData: { messages, lastSeekTime } }) as unknown as PlayerState;
const names = (messages: readonly { topic: string; receiveTime: { sec: number } }[]) =>
  messages.map(({ topic, receiveTime }) => `${topic}${receiveTime.sec}`);

const ALL: SubscribePayload[] = [{ topic: "/a" }, { topic: "/rare" }];

describe("MissedMessages", () => {
  it("leaves out the frame the panel has, frames without a change and other topics", () => {
    const first = frame([message("/a", 1)]);
    const missed = new MissedMessages(first);
    missed.add(first, ALL);
    const second = frame([message("/a", 2), message("/else", 2)]);
    missed.add(second, ALL);
    missed.add(second, ALL);
    expect(names(missed.take())).toEqual(["/a2"]);
  });

  it("drops the oldest past the limit, but not the last one of a topic", () => {
    const missed = new MissedMessages(frame([]), 10_000);
    missed.add(frame([message("/rare", 0, 1000)]), ALL);
    for (let sec = 1; sec <= 20; sec++) {
      missed.add(frame([message("/a", sec, 1000)]), ALL);
    }
    const kept = names(missed.take());
    expect(kept[0]).toBe("/rare0");
    expect(kept.at(-1)).toBe("/a20");
    expect(kept.length).toBeLessThanOrEqual(9);
  });

  it("keeps one message of a sampled topic, in order with the others", () => {
    const missed = new MissedMessages(frame([]));
    const subscriptions: SubscribePayload[] = [
      { topic: "/a" },
      { topic: "/image", samplingRequest: { mode: "latest-per-render-tick" } },
    ];
    missed.add(frame([message("/image", 1), message("/a", 1)]), subscriptions);
    missed.add(frame([message("/image", 2)]), subscriptions);
    missed.add(frame([message("/a", 3)]), subscriptions);
    expect(names(missed.take())).toEqual(["/a1", "/image2", "/a3"]);
  });

  it("forgets what came before a seek in the live history", () => {
    const missed = new MissedMessages(frame([]));
    missed.add(frame([message("/a", 9)]), ALL);
    missed.add(frame([message("/a", 3)], 2), ALL);
    expect(names(missed.take())).toEqual(["/a3"]);
  });
});
