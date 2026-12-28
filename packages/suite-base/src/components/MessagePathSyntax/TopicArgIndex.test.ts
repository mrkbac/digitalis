// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@digitalis/message-path";
import { MessageEvent } from "@digitalis/suite";

import { TopicArgIndex } from "./TopicArgIndex";

const arg = { topicName: "/req", path: ["data"] };
const at = (sec: number, data: unknown, topic = "/req"): MessageEvent => ({
  topic,
  schemaName: "",
  receiveTime: { sec, nsec: 0 },
  message: { data },
  sizeInBytes: 0,
});

describe("TopicArgIndex", () => {
  it("pairs with the value received last at or before the message", () => {
    const index = new TopicArgIndex();
    expect(index.setArgs([arg])).toEqual(new Set(["/req"]));
    // read from the playhead first, then an earlier window
    index.add([at(10, 3), at(20, 4), at(5, 9, "/other")]);
    index.add([at(2, 1), at(4, 2)]);

    const valueAt = (sec: number) => index.resolverAt({ sec, nsec: 0 })(arg);
    expect(valueAt(1)).toBeUndefined();
    expect(valueAt(2)).toBe(1);
    expect(valueAt(9)).toBe(2);
    expect(valueAt(10)).toBe(3);
    expect(valueAt(99)).toBe(4);
  });

  it.each<[string, number | undefined]>([
    ["/a.x - /req.data", 3],
    ["(/a.x - /req.data).@max_age(2.5)", 3],
    ["(/a.x - /req.data).@max_age(2.4)", undefined],
    ["(/a.x - /req.data).@max_age(2.4) + 1", undefined],
    ["/a.x.@sub(/req.data).@max_age(2.4).@abs", undefined],
    ["/a.x.@sub(/req.data).@max_age(2.4) * 1", undefined],
    ["/a.x.@sub(/req.data).@delta.@max_age(2.4)", undefined],
    ["(/a.x - /req.data).@max_age(9).@max_age(2.4)", undefined],
    // An unset variable is no number
    ["(/a.x - /req.data).@max_age($limit)", undefined],
  ])("limits the age of the values %s reads", (text, expected) => {
    const path = parseMessagePath(text)!;
    const index = TopicArgIndex.forPaths([path]);
    index.add([{ ...at(10, 3), receiveTime: { sec: 9, nsec: 5e8 } }]);
    expect(index.resolverFor(path, { sec: 12, nsec: 0 })(arg)).toBe(expected);
  });

  it.each([0, 9e8])("includes the age limit itself, from %d ns into a second on", (startNsec) => {
    // GIVEN a value received at 10 s + startNsec, and a limit of 0.3 s
    const path = parseMessagePath("(/a.x - /req.data).@max_age(0.3)")!;
    const index = TopicArgIndex.forPaths([path]);
    index.add([{ ...at(10, 3), receiveTime: { sec: 10, nsec: startNsec } }]);

    // WHEN it is read 1 ns before the limit, at it, and 1 ns after it
    const values = [299_999_999, 300_000_000, 300_000_001].map((age) => {
      const nsec = startNsec + age;
      const time = { sec: 10 + Math.floor(nsec / 1e9), nsec: nsec % 1e9 };
      return index.resolverFor(path, time)(arg);
    });

    // THEN only the last read is too late
    expect(values).toEqual([3, 3, undefined]);
  });

  it("reads array elements, negative indexes from the end", () => {
    const first = { topicName: "/req", path: ["data", 0] };
    const last = { topicName: "/req", path: ["data", -1] };
    const field = { topicName: "/req", path: ["data", "0"] };
    const index = TopicArgIndex.forPaths([parseMessagePath("/a.x - /req.data[0] - /req.data[-1]")]);
    index.setArgs([first, last, field]);
    index.add([at(1, [3, 4, 5])]);
    const resolve = index.resolverAt({ sec: 1, nsec: 0 });
    expect(resolve(first)).toBe(3);
    expect(resolve(last)).toBe(5);
    // A field named "0" has a column of its own
    expect(index.tracks(field)).toBe(true);
    index.add([at(2, { 0: 7 })]);
    expect(index.resolverAt({ sec: 2, nsec: 0 })(field)).toBe(7);
  });

  it("drops non-numeric values and keeps tracked fields on setArgs", () => {
    const index = new TopicArgIndex();
    index.setArgs([arg]);
    index.add([at(1, 7), at(2, "text")]);
    expect(index.resolverAt({ sec: 3, nsec: 0 })(arg)).toBeUndefined();
    expect(index.setArgs([arg, { topicName: "/req", path: ["x"] }])).toEqual(new Set(["/req"]));
    expect(index.setArgs([arg])).toEqual(new Set());
    expect(index.resolverAt({ sec: 1, nsec: 0 })(arg)).toBe(7);
  });

  it("tells apart receive times 1 ns apart, also months after the first one", () => {
    const index = new TopicArgIndex();
    index.setArgs([arg]);
    const sec = 1_700_000_000;
    const later = sec + 200 * 24 * 3600;
    index.add([
      { ...at(0, 5), receiveTime: { sec, nsec: 100 } },
      { ...at(0, 6), receiveTime: { sec: later, nsec: 2 } },
    ]);
    expect(index.resolverAt({ sec, nsec: 0 })(arg)).toBeUndefined();
    expect(index.resolverAt({ sec, nsec: 100 })(arg)).toBe(5);
    expect(index.resolverAt({ sec: later, nsec: 1 })(arg)).toBe(5);
    expect(index.resolverAt({ sec: later, nsec: 2 })(arg)).toBe(6);
  });

  it("keeps the last value before the trim time", () => {
    const index = new TopicArgIndex();
    index.setArgs([arg]);
    index.add([at(1, 1), at(2, 2), at(3, 3)]);
    index.trimBefore({ sec: 2.5, nsec: 0 });
    expect(index.resolverAt({ sec: 2.5, nsec: 0 })(arg)).toBe(2);
    expect(index.resolverAt({ sec: 1, nsec: 0 })(arg)).toBeUndefined();
  });

  it("keeps a frame's values flat: only what this and later frames pair with", () => {
    const index = TopicArgIndex.forPaths([parseMessagePath("/a.data.@sub(/req.data)")]);
    index.addFrame([at(1, 1), at(2, 2)]);
    index.addFrame([at(3, 3, "/a"), at(4, 4)]);
    expect(index.resolverAt({ sec: 3, nsec: 0 })(arg)).toBe(2);
    expect(index.resolverAt({ sec: 1, nsec: 0 })(arg)).toBeUndefined();
    expect(index.resolverAt({ sec: 9, nsec: 0 })(arg)).toBe(4);
  });

  it("keeps only the value a kept message pairs with while its topic is silent", () => {
    const index = TopicArgIndex.forPaths([parseMessagePath("/a.data.@sub(/req.data)")]);
    index.addFrame([at(1, 1)]);
    index.addFrame([at(2, 10, "/a")]);
    const kept = [{ sec: 2, nsec: 0 }];
    for (const sec of [3, 4, 5]) {
      index.addFrame([at(sec, sec)], kept);
    }
    const valueAt = (sec: number) => index.resolverAt({ sec, nsec: 0 })(arg);
    // The kept /a message still pairs with 1, newer messages with 5; 3 and 4 are gone
    expect(valueAt(2)).toBe(1);
    expect(valueAt(4)).toBe(1);
    expect(valueAt(5)).toBe(5);
  });

  it("keeps the value each kept message pairs with", () => {
    const index = TopicArgIndex.forPaths([parseMessagePath("/a.data.@sub(/req.data)")]);
    index.addFrame([at(1, 1)]);
    index.addFrame([at(2, 10, "/a"), at(3, 3), at(4, 10, "/a")]);
    // A batch of /a at 2 and 4 is kept while /req goes on
    const kept = [
      { sec: 2, nsec: 0 },
      { sec: 4, nsec: 0 },
    ];
    index.addFrame([at(5, 5)], kept);
    index.addFrame([at(6, 6)], kept);
    const valueAt = (sec: number) => index.resolverAt({ sec, nsec: 0 })(arg);
    expect(valueAt(2)).toBe(1);
    expect(valueAt(4)).toBe(3);
    expect(valueAt(6)).toBe(6);
  });

  it("keeps a dotted field name apart from nested fields", () => {
    const index = TopicArgIndex.forPaths([parseMessagePath('/a.x + /b."x.y" - /b.x.y')]);
    index.add([
      {
        topic: "/b",
        schemaName: "",
        receiveTime: { sec: 1, nsec: 0 },
        sizeInBytes: 0,
        message: { "x.y": 7, x: { y: 3 } },
      },
    ]);
    const resolve = index.resolverAt({ sec: 2, nsec: 0 });
    expect(resolve({ topicName: "/b", path: ["x.y"] })).toBe(7);
    expect(resolve({ topicName: "/b", path: ["x", "y"] })).toBe(3);
  });
});
