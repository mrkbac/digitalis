// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath } from "@digitalis/message-path";
import { simpleGetMessagePathDataItems } from "@digitalis/suite-base/components/MessagePathSyntax/simpleGetMessagePathDataItems";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { createMatcher } from "./createMatcher";

/** What each of the messages says about `text`, one second apart */
function statesOf(text: string, messages: unknown[]): string[] {
  const path = parseMessagePath(text)!;
  const match = createMatcher(path, (message) =>
    simpleGetMessagePathDataItems(message, path).map((value) => ({ value, path: text })),
  );
  return messages.map((message, sec) =>
    match({ topic: "/a", receiveTime: { sec, nsec: 0 }, message } as MessageEvent),
  );
}

describe("createMatcher", () => {
  it("reads comparisons as conditions", () => {
    const messages = [{ x: 79 }, { x: 81 }, { x: 80 }, {}];
    expect(statesOf("/a.x > 80", messages)).toEqual(["no", "yes", "no", "no"]);
    expect(statesOf("/a.x >= 80 and /a.x < 81", messages)).toEqual(["no", "no", "yes", "no"]);
  });

  it("reads a boolean as a condition", () => {
    expect(statesOf("/a.on", [{ on: false }, { on: true }])).toEqual(["no", "yes"]);
  });

  it("is true where any item of a list is", () => {
    const messages = [{ v: [1, 2] }, { v: [1, 9] }, { v: [] }];
    expect(statesOf("/a.v[:] > 5", messages)).toEqual(["no", "yes", "no"]);
  });

  it("is true where a filter leaves something", () => {
    const messages = [{ s: [{ level: 0 }] }, { s: [{ level: 0 }, { level: 2 }] }, { s: [] }];
    expect(statesOf("/a.s[:]{level==2}", messages)).toEqual(["no", "yes", "no"]);
    expect(statesOf("/a.s[:]{level==2}.level * 2", messages)).toEqual(["no", "yes", "no"]);
  });

  it("takes each message with a value otherwise", () => {
    expect(statesOf("/a.x", [{ x: 0 }, {}, { x: 1 }])).toEqual(["value", "no", "value"]);
    expect(statesOf("/a", [{ x: 0 }])).toEqual(["value"]);
  });

  it("compares the result of a function over time", () => {
    const messages = [{ x: 0 }, { x: 1 }, { x: 5 }, { x: 5 }];
    expect(statesOf("/a.x.derivative() > 2", messages)).toEqual(["no", "no", "yes", "no"]);
    expect(statesOf("/a.x.delta()", messages)).toEqual(["no", "value", "value", "value"]);
  });
});
