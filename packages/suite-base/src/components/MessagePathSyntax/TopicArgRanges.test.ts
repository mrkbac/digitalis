// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@digitalis/message-path";
import { MessageEvent, SubscribeMessageRangeArgs } from "@digitalis/suite";

import { TopicArgRanges } from "./TopicArgRanges";

const at = (sec: number, data: number): MessageEvent => ({
  topic: "/b",
  schemaName: "",
  receiveTime: { sec, nsec: 0 },
  sizeInBytes: 0,
  message: { data },
});

async function* batches(...items: MessageEvent[][]) {
  yield* items;
}

describe("TopicArgRanges", () => {
  it("reads the other topics a path uses, then reports them read", async () => {
    const reads: SubscribeMessageRangeArgs["onNewRangeIterator"][] = [];
    const subscribe = vi.fn(
      ({
        onNewRangeIterator,
      }: {
        topic: string;
        onNewRangeIterator: SubscribeMessageRangeArgs["onNewRangeIterator"];
      }) => {
        reads.push(onNewRangeIterator);
        return () => {};
      },
    );
    const onRead = vi.fn();
    const ranges = new TopicArgRanges(subscribe, onRead);
    const path = parseMessagePath("/a.data.@sub(/b.data)");

    ranges.setPaths([path, parseMessagePath("/a.data")]);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe.mock.calls[0]![0].topic).toBe("/b");
    expect(ranges.isRead(path)).toBe(false);
    expect(ranges.readVersion(path)).toBe("0");
    expect(ranges.isRead(parseMessagePath("/a.data"))).toBe(true);

    await reads[0]!(batches([at(1, 2)], [at(5, 3)]));
    expect(onRead).toHaveBeenCalledTimes(1);
    expect(ranges.isRead(path)).toBe(true);
    expect(ranges.readVersion(path)).toBe("1");
    expect(ranges.readVersion(parseMessagePath("/a.data"))).toBe("");
    const arg = { topicName: "/b", path: ["data"] };
    expect(ranges.index.resolverAt({ sec: 4, nsec: 0 })(arg)).toBe(2);

    // The same paths again: no new read
    ranges.setPaths([path]);
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it("is not read for a new field of a topic read already until that topic is read again", async () => {
    const reads: SubscribeMessageRangeArgs["onNewRangeIterator"][] = [];
    const ranges = new TopicArgRanges(({ onNewRangeIterator }) => {
      reads.push(onNewRangeIterator);
      return () => {};
    }, vi.fn());
    const first = parseMessagePath("/a.data.@sub(/b.data)");
    ranges.setPaths([first]);
    await reads[0]!(batches([at(1, 2)]));
    expect(ranges.isRead(first)).toBe(true);

    // A path reading another field of /b, before and after it is tracked
    const second = parseMessagePath("/c.data.@sub(/b.extra)");
    expect(ranges.isRead(second)).toBe(false);
    ranges.setPaths([first, second]);
    expect(ranges.isRead(second)).toBe(false);
    await reads[1]!(batches([at(1, 2)]));
    expect(ranges.isRead(second)).toBe(true);
  });
});
