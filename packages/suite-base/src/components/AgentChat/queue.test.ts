// SPDX-License-Identifier: MPL-2.0

import { emptyQueue, interrupt, Queue, takeNext } from "./queue";

describe("takeNext", () => {
  it("sends the queue in order, one per turn, after a run that ended normally", () => {
    let queue: Queue = { ...emptyQueue, messages: ["a", "b"], ended: true };
    const sent: string[] = [];
    for (let next = takeNext(queue); next != undefined; next = takeNext(queue)) {
      sent.push(next.text);
      queue = next.rest;
    }
    expect(sent).toEqual(["a", "b"]);
  });

  it("does not send the queue after an error or a stop", () => {
    expect(takeNext({ ...emptyQueue, messages: ["a"] })).toBeUndefined();
  });

  it("sends an interrupting message first, even after a stop", () => {
    const next = takeNext({ messages: ["a"], now: "b", ended: false });
    expect(next?.text).toBe("b");
    expect(next?.rest).toEqual({ messages: ["a"], now: undefined, ended: false });
  });

  it("keeps an earlier interrupt that was not sent yet, at the front of the queue", () => {
    const queue = interrupt(interrupt({ ...emptyQueue, messages: ["a"] }, "b"), "c");
    expect(queue).toEqual({ messages: ["b", "a"], now: "c", ended: false });
  });
});
