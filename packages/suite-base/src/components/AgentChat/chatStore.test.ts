// SPDX-License-Identifier: MPL-2.0

import {
  addVersion,
  appendTurn,
  shownMessages,
  shownTurns,
  showVersion,
  threadFrom,
  Turn,
  updateLastTurn,
} from "./chatStore";
import { ChatMessage } from "./openrouter";

const ask = (text: string): ChatMessage => ({ role: "user", content: text });
const say = (text: string): ChatMessage => ({ role: "assistant", content: text });
const turn = (q: string, a?: string, cost?: number): Turn => ({
  messages: a == undefined ? [ask(q)] : [ask(q), say(a)],
  ...(cost != undefined && { usage: { tokens: 1, cachedTokens: 0, cost } }),
});
const texts = (messages: ChatMessage[]) => messages.map((m) => m.content);

describe("chat versions", () => {
  it("reads a chat saved before versions as one version per question", () => {
    const thread = threadFrom([ask("a"), say("A"), ask("b"), say("B")], {
      2: { tokens: 5, cachedTokens: 0 },
    });
    expect(shownTurns(thread).map(({ count }) => count)).toEqual([1, 1]);
    const { messages, usage } = shownMessages(thread);
    expect(texts(messages)).toEqual(["a", "A", "b", "B"]);
    expect(usage).toEqual({ 2: { tokens: 5, cachedTokens: 0 } });
    expect(threadFrom([])).toBeUndefined();
  });

  it("keeps the old version when a question is edited, and what came after it", () => {
    let thread = appendTurn(undefined, turn("a", "A", 0.1));
    thread = appendTurn(thread, turn("b", "B", 0.2));
    thread = appendTurn(thread, turn("c", "C", 0.3));
    // Edit "b": a new version with nothing after it yet
    thread = addVersion(thread, 1, turn("b2"));
    thread = updateLastTurn(thread, (last) => ({
      messages: [...last.messages, say("B2")],
      usage: { tokens: 1, cachedTokens: 0, cost: 0.5 },
    }));
    expect(texts(shownMessages(thread).messages)).toEqual(["a", "A", "b2", "B2"]);
    expect(shownTurns(thread).map(({ count, shown }) => [count, shown])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    // Usage follows the version shown, keyed by its question's index
    expect(shownMessages(thread).usage[2]?.cost).toBe(0.5);

    const back = showVersion(thread, 1, 0);
    expect(texts(shownMessages(back).messages)).toEqual(["a", "A", "b", "B", "c", "C"]);
    expect(shownMessages(back).usage[2]?.cost).toBe(0.2);
    expect(shownMessages(back).usage[4]?.cost).toBe(0.3);
    // The thread it came from is unchanged
    expect(texts(shownMessages(thread).messages)).toEqual(["a", "A", "b2", "B2"]);
  });

  it("adds a retry as another version and asks on after the version shown", () => {
    let thread = appendTurn(undefined, turn("a", "A1"));
    thread = addVersion(thread, 0, turn("a", "A2"));
    thread = addVersion(thread, 0, turn("a", "A3"));
    thread = showVersion(thread, 0, 1);
    thread = appendTurn(thread, turn("b", "B"));
    expect(texts(shownMessages(thread).messages)).toEqual(["a", "A2", "b", "B"]);
    expect(texts(shownMessages(showVersion(thread, 0, 2)).messages)).toEqual(["a", "A3"]);
    expect(shownTurns(showVersion(thread, 0, 9))[0]?.shown).toBe(2);
  });
});
