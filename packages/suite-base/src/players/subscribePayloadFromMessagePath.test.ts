// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { parseMessagePath } from "@digitalis/message-path";
import {
  subscribePayloadFromMessagePath,
  topicArgSubscribePayloads,
} from "@digitalis/suite-base/players/subscribePayloadFromMessagePath";

describe("subscribePayloadFromMessagePath", () => {
  it("handles whole topic paths", () => {
    const result = subscribePayloadFromMessagePath("topic", "partial");
    expect(result).toEqual({ topic: "topic", preloadType: "partial" });
  });

  it("needs no topic for a constant", () => {
    expect(subscribePayloadFromMessagePath("2 * 4")).toBeUndefined();
  });

  it("handles specific field paths", () => {
    const result = subscribePayloadFromMessagePath("topic.field");
    expect(result).toEqual({ topic: "topic", fields: ["field"], preloadType: "partial" });
  });

  it("handles nested field paths", () => {
    const result = subscribePayloadFromMessagePath("topic.field.subfield");
    expect(result).toEqual({ topic: "topic", fields: ["field"], preloadType: "partial" });
  });

  it("subscribes to the fields an expression reads", () => {
    expect(subscribePayloadFromMessagePath("/topic.a - /topic.b.c * 2")).toEqual({
      topic: "/topic",
      fields: ["a", "b"],
      preloadType: "partial",
    });
    expect(topicArgSubscribePayloads(parseMessagePath("/topic.a - /other.b.c"))).toEqual([
      { topic: "/other", preloadType: "partial", fields: ["b"], pairsWith: ["/topic"] },
    ]);
  });

  it("subscribes to the whole message when a modifier precedes the first field", () => {
    expect(subscribePayloadFromMessagePath("topic.@quat.w")).toEqual({
      topic: "topic",
      preloadType: "partial",
    });
    expect(subscribePayloadFromMessagePath("topic.field.@product(a, b)")).toEqual({
      topic: "topic",
      fields: ["field"],
      preloadType: "partial",
    });
  });

  it("needs only the stamp for .@delay", () => {
    expect(subscribePayloadFromMessagePath("topic{x==1}.@delay")).toEqual({
      topic: "topic",
      fields: ["x", "header", "timestamp", "sec", "nsec", "nanosec"],
      preloadType: "partial",
    });
  });

  it("handles complex paths", () => {
    const result = subscribePayloadFromMessagePath("topic{x==1}.field[:].subfield");
    // The filter reads `x` of the message, so it must survive slicing
    expect(result).toEqual({ topic: "topic", fields: ["x", "field"], preloadType: "partial" });
    expect(subscribePayloadFromMessagePath("topic{a.b==1}{c==$v}.field{d==2}.e")).toEqual({
      topic: "topic",
      fields: ["a", "c", "field"],
      preloadType: "partial",
    });
    // Every field of a filter with `not`, `and` and `or`
    expect(subscribePayloadFromMessagePath("topic{a==1 or not b.c}.field")).toEqual({
      topic: "topic",
      fields: ["a", "b", "field"],
      preloadType: "partial",
    });
  });
});
